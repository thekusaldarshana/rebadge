/**
 * Scan, classify, decide, and canonical PlanArtifact builder
 * (P2.04, P2.05, P2.06, plans/05-engine-pipeline.md).
 */
import {
  adjustEnglishArticleEdit,
  aggregatePossibleMatches,
  applyRecordedDecisions,
  applyTextEdits,
  assignSurface,
  buildClusters,
  classifyContext,
  compileMatcher,
  compilePolicy,
  compileSurfaceCatalog,
  computeReplacement,
  createOccurrence,
  detectBrandCollisions,
  discoverPossibleMatches,
  evaluatePolicy,
  matchText,
  RebadgeError,
  type Cluster,
  type CollisionReport,
  type Occurrence,
  type OccurrenceContext,
  type PolicyTraceEntry,
  type PolicyWarning,
  type PossibleMatch,
  type PossibleMatchGroup,
  type RawMatch,
  type StaleDecision,
  type TextEdit,
} from "@rebadge/core";
import {
  PlanArtifactSchema,
  type Advisory,
  type PlanArtifact,
  type RegenerateStep,
} from "@rebadge/presets";
import { evaluateAdvisories, type AdapterAdvisorySignal } from "./advisory-engine.js";
import { loadResolvedConfig, type LoadConfigOptions, type ResolvedConfig } from "./config.js";
import { buildInventory, type InventoryEntry, type InventoryResult } from "./inventory.js";
import { computePlanHash } from "./plan-artifact.js";
import type {
  AdapterDetection,
  AdapterFileRole,
  AdapterHook,
  Clock,
  Reporter,
  Vcs,
} from "./ports.js";
import { NullReporter, RealClock } from "./vcs.js";

export const TOOL_VERSION = "0.1.1";

export interface BuildPlanOptions extends LoadConfigOptions {
  readonly vcs?: Vcs;
  readonly adapters?: readonly AdapterHook[];
  readonly reporter?: Reporter;
  readonly clock?: Clock;
  readonly useGit?: boolean;
  readonly includeUntracked?: boolean;
}

export interface OccurrenceDetail {
  readonly occurrence: Occurrence;
  readonly policyTrace: readonly PolicyTraceEntry[];
  readonly winningRuleId: string | null;
}

export interface PlanBuildResult {
  readonly plan: PlanArtifact;
  readonly resolvedConfig: ResolvedConfig;
  readonly inventory: InventoryResult;
  readonly occurrences: readonly Occurrence[];
  readonly occurrenceDetails: ReadonlyMap<string, OccurrenceDetail>;
  readonly clusters: readonly Cluster[];
  readonly openReviewClusters: readonly Cluster[];
  readonly staleDecisions: readonly StaleDecision[];
  readonly collisions: CollisionReport;
  readonly policyWarnings: readonly PolicyWarning[];
  readonly adapterDetections: readonly AdapterDetection[];
  readonly possibleMatches: readonly PossibleMatchGroup[];
  readonly warnings: readonly string[];
}

function getLineCol(
  text: string,
  index: number,
): { readonly line: number; readonly column: number } {
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNl = i;
    }
  }
  return { line, column: index - lastNl };
}

function getLineText(text: string, start: number, end: number): string {
  let lineStart = start;
  while (lineStart > 0 && text.charCodeAt(lineStart - 1) !== 10) lineStart--;
  let lineEnd = end;
  while (
    lineEnd < text.length &&
    text.charCodeAt(lineEnd) !== 10 &&
    text.charCodeAt(lineEnd) !== 13
  ) {
    lineEnd++;
  }
  const line = text.slice(lineStart, lineEnd);
  return line.length <= 200 ? line : `${line.slice(0, 197)}...`;
}

function charToUtf8Offset(text: string, charIndex: number): number {
  return new TextEncoder().encode(text.slice(0, charIndex)).length;
}

/**
 * Compute deepest-first single-segment rename steps so renaming a file AND its parent
 * directory never conflicts and is trivially reversible in reverse order.
 */
function computePathRenames(
  allPaths: readonly string[],
  matcher: ReturnType<typeof compileMatcher>,
  resolvedConfig: ResolvedConfig,
  policy: ReturnType<typeof compilePolicy>,
  surfaceCatalog: ReturnType<typeof compileSurfaceCatalog>,
  occurrencesOut: Occurrence[],
  detailsOut: Map<string, OccurrenceDetail>,
): {
  readonly renames: PlanArtifact["renames"];
  readonly pathOccurrences: readonly Occurrence[];
} {
  const dirSet = new Set<string>();
  const fileSet = new Set<string>(allPaths);
  for (const p of allPaths) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) {
      dirSet.add(parts.slice(0, i).join("/"));
    }
  }

  interface CandidateRename {
    readonly from: string;
    readonly to: string;
    readonly kind: "file" | "dir";
    readonly depth: number;
    readonly occurrenceIds: string[];
  }

  const candidates: CandidateRename[] = [];
  const pathOccurrences: Occurrence[] = [];

  const processPath = (fullPath: string, kind: "file" | "dir"): void => {
    const lastSlash = fullPath.lastIndexOf("/");
    const parent = lastSlash >= 0 ? fullPath.slice(0, lastSlash) : "";
    const base = lastSlash >= 0 ? fullPath.slice(lastSlash + 1) : fullPath;

    const rawMatches = matchText(base, matcher);
    if (rawMatches.length === 0) return;

    const edits: TextEdit[] = [];
    const occIds: string[] = [];

    for (const m of rawMatches) {
      const sub = computeReplacement(
        m,
        resolvedConfig.to,
        resolvedConfig.overrides,
        "path-segment",
      );
      const replacement = sub.replacement;
      const context: OccurrenceContext = {
        fileKind: kind === "dir" ? "unknown" : "code",
        role: "path-segment",
        isReferenceLike: false,
        snippet: fullPath,
        lineText: fullPath,
        normalizedPattern: `path:${base}`,
      };
      const surface = assignSurface(
        {
          file: fullPath,
          locationKind: "path",
          matchedText: m.text,
          context,
        },
        surfaceCatalog,
      );
      const baseOcc = createOccurrence({
        kind: "path",
        file: fullPath,
        match: m,
        replacement,
        context,
        surface,
      });

      const evalRes = evaluatePolicy(baseOcc, policy);
      const decided: Occurrence = { ...baseOcc, decision: evalRes.decision };
      pathOccurrences.push(decided);
      occurrencesOut.push(decided);
      detailsOut.set(decided.id, {
        occurrence: decided,
        policyTrace: evalRes.trace,
        winningRuleId: evalRes.winningRuleId,
      });

      if (decided.decision?.action === "rewrite" && replacement !== m.text) {
        edits.push({
          start: m.charStart,
          end: m.charEnd,
          replacement,
          occurrenceId: decided.id,
        });
        occIds.push(decided.id);
      }
    }

    if (edits.length > 0) {
      const newBase = applyTextEdits(base, edits);
      if (newBase !== base) {
        const to = parent ? `${parent}/${newBase}` : newBase;
        candidates.push({
          from: fullPath,
          to,
          kind,
          depth: fullPath.split("/").length,
          occurrenceIds: occIds,
        });
      }
    }
  };

  for (const f of [...fileSet].sort()) {
    processPath(f, "file");
  }
  for (const d of [...dirSet].sort()) {
    processPath(d, "dir");
  }

  candidates.sort((a, b) => {
    if (b.depth !== a.depth) return b.depth - a.depth;
    if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1;
    return a.from > b.from ? -1 : a.from < b.from ? 1 : 0;
  });

  const renamedFromSet = new Set(candidates.map((c) => c.from));
  const seenTargetsLower = new Map<string, string>();
  const existingUnchangedLower = new Map<string, string>();

  for (const p of [...fileSet, ...dirSet]) {
    if (!renamedFromSet.has(p)) {
      existingUnchangedLower.set(p.toLowerCase(), p);
    }
  }

  for (const c of candidates) {
    const lowerTo = c.to.toLowerCase();
    const isCaseOnlySelf = c.from.toLowerCase() === lowerTo;
    if (!isCaseOnlySelf && existingUnchangedLower.has(lowerTo)) {
      throw new RebadgeError({
        code: "E_RENAME_COLLISION",
        message: `Rename "${c.from}" -> "${c.to}" collides with existing path "${existingUnchangedLower.get(lowerTo)}".`,
        remediation:
          "Exclude one of the paths or add a protect rule for the colliding path segment.",
      });
    }
    const prev = seenTargetsLower.get(lowerTo);
    if (prev && prev !== c.from) {
      throw new RebadgeError({
        code: "E_RENAME_COLLISION",
        message: `Multiple renames map to colliding target "${c.to}" (from "${prev}" and "${c.from}").`,
        remediation:
          "Add an explicit override or protect rule to disambiguate the colliding path rename.",
      });
    }
    seenTargetsLower.set(lowerTo, c.from);
  }

  const renames: PlanArtifact["renames"] = candidates.map((c) => ({
    from: c.from,
    to: c.to,
    kind: c.kind,
    occurrenceIds: c.occurrenceIds,
  }));

  return { renames, pathOccurrences };
}

/**
 * Build a complete, deterministic rebrand plan (no files are mutated).
 */
export async function buildPlan(options: BuildPlanOptions): Promise<PlanBuildResult> {
  const reporter: Reporter = options.reporter ?? new NullReporter();
  const clock: Clock = options.clock ?? new RealClock();
  const adapters = options.adapters ?? [];
  const warnings: string[] = [];

  const stageStart = clock.nowMs();
  reporter.emit({ type: "stage:start", stage: "config" });
  const resolvedConfig = await loadResolvedConfig(options);
  warnings.push(...resolvedConfig.warnings);
  reporter.emit({ type: "stage:end", stage: "config", durationMs: clock.nowMs() - stageStart });

  const invStart = clock.nowMs();
  reporter.emit({ type: "stage:start", stage: "inventory" });
  const effectiveIncludeUntracked =
    options.includeUntracked ?? resolvedConfig.config.paths?.includeUntracked;
  const inventory = await buildInventory({
    vfs: options.vfs,
    ...(options.vcs ? { vcs: options.vcs } : {}),
    presetData: resolvedConfig.presetData,
    ...(resolvedConfig.config.paths?.include
      ? { includeGlobs: resolvedConfig.config.paths.include }
      : {}),
    ...(resolvedConfig.config.paths?.exclude
      ? { excludeGlobs: resolvedConfig.config.paths.exclude }
      : {}),
    ...(resolvedConfig.config.limits ? { limits: resolvedConfig.config.limits } : {}),
    ...(options.useGit !== undefined ? { useGit: options.useGit } : {}),
    ...(effectiveIncludeUntracked !== undefined
      ? { includeUntracked: effectiveIncludeUntracked }
      : {}),
  });
  warnings.push(...inventory.warnings);
  reporter.emit({
    type: "stage:end",
    stage: "inventory",
    durationMs: clock.nowMs() - invStart,
    detail: `${inventory.entries.length} files (${inventory.editableEntries.length} editable)`,
  });

  const adapterDetections: AdapterDetection[] = [];
  const roleByFile = new Map<string, AdapterFileRole>();
  const adapterRegenerateSteps: RegenerateStep[] = [];
  const adapterSignals: AdapterAdvisorySignal[] = [];

  for (const adapter of adapters) {
    const det = await adapter.detect(options.vfs, inventory.allPaths);
    if (!det) continue;
    adapterDetections.push(det);
    const roles = await adapter.roles(options.vfs, inventory.allPaths);
    for (const r of roles) {
      roleByFile.set(r.path, r);
    }
    if (adapter.regenerate) {
      adapterRegenerateSteps.push(...(await adapter.regenerate(options.vfs, inventory.allPaths)));
    }
    if (adapter.advisorySignals) {
      adapterSignals.push(...(await adapter.advisorySignals(options.vfs, inventory.allPaths)));
    }
  }

  const scanStart = clock.nowMs();
  reporter.emit({ type: "stage:start", stage: "scan" });

  const matcher = compileMatcher(resolvedConfig.from, resolvedConfig.overrides);
  const collisions = detectBrandCollisions(
    resolvedConfig.from,
    resolvedConfig.to,
    resolvedConfig.overrides,
  );
  for (const cw of collisions.warnings) {
    warnings.push(cw.message);
  }

  const surfaceCatalog = compileSurfaceCatalog(resolvedConfig.presetData.surfaceCatalog);
  const policy = compilePolicy(resolvedConfig.policyRules, surfaceCatalog);
  for (const pw of policy.warnings) {
    warnings.push(pw.message);
  }

  const maxOccPerFile = resolvedConfig.config.limits?.maxOccurrencesPerFile ?? 50_000;
  const allOccurrences: Occurrence[] = [];
  const occurrenceDetails = new Map<string, OccurrenceDetail>();
  const fileEntriesByPath = new Map<string, InventoryEntry>();
  for (const entry of inventory.editableEntries) {
    fileEntriesByPath.set(entry.path, entry);
  }

  const adapterById = new Map(adapters.map((a) => [a.id, a]));
  const perFilePossibleMatches: {
    readonly file: string;
    readonly matches: readonly PossibleMatch[];
  }[] = [];
  const LEGAL_FILE_RE = /(?:^|\/)(?:LICENSE|COPYING|NOTICE|PATENTS)(?:\.[^/]+)?$/i;

  for (const entry of inventory.editableEntries) {
    const text = entry.text ?? "";
    const fileRole = roleByFile.get(entry.path);
    const adapter = fileRole ? adapterById.get(fileRole.adapterId) : undefined;

    const structuredEdits =
      adapter?.structuredEdits && fileRole
        ? await adapter.structuredEdits({
            from: resolvedConfig.from,
            to: resolvedConfig.to,
            filePath: entry.path,
            content: text,
            role: fileRole.role,
            fileKind: entry.fileKind,
          })
        : [];

    const coveredSpans: { readonly start: number; readonly end: number }[] = [];

    for (const se of structuredEdits) {
      coveredSpans.push({ start: se.start, end: se.end });
      const pos = getLineCol(text, se.start);
      const lineText = getLineText(text, se.start, se.end);
      const syntheticMatch: RawMatch = {
        charStart: se.start,
        charEnd: se.end,
        byteStart: charToUtf8Offset(text, se.start),
        byteEnd: charToUtf8Offset(text, se.end),
        line: pos.line,
        column: pos.column,
        text: se.matchedText,
        style: "extra",
        nameRef: resolvedConfig.from.name.joined,
        isSingleWord: false,
      };
      const context: OccurrenceContext = {
        fileKind: entry.fileKind,
        role: "value",
        isReferenceLike: se.surface === "url-external" || se.surface === "email",
        snippet: lineText,
        lineText,
        normalizedPattern: `${se.surface}:${se.structuredPath}:${se.matchedText}`,
        structuredPath: se.structuredPath,
      };
      const adapterDecision = se.action
        ? {
            action: se.action,
            source: { kind: "adapter" as const, ref: fileRole?.adapterId ?? "adapter" },
            ...(se.reason !== undefined ? { reason: se.reason } : {}),
          }
        : undefined;

      const baseOcc = createOccurrence({
        kind: "content",
        file: entry.path,
        match: syntheticMatch,
        replacement: se.replacement,
        context,
        surface: se.surface,
        ...(adapterDecision ? { decision: adapterDecision } : {}),
      });

      const evalRes = adapterDecision
        ? {
            decision: adapterDecision,
            winningRuleId: `adapter:${fileRole?.adapterId ?? "adapter"}`,
            trace: [] as readonly PolicyTraceEntry[],
          }
        : evaluatePolicy(baseOcc, policy);

      const finalOcc: Occurrence = { ...baseOcc, decision: evalRes.decision };
      allOccurrences.push(finalOcc);
      occurrenceDetails.set(finalOcc.id, {
        occurrence: finalOcc,
        policyTrace: evalRes.trace,
        winningRuleId: evalRes.winningRuleId,
      });
    }

    const rawMatches = matchText(text, matcher);
    if (rawMatches.length > maxOccPerFile) {
      throw new RebadgeError({
        code: "E_CONFIG_INVALID",
        message: `File "${entry.path}" has ${rawMatches.length} matches, exceeding maxOccurrencesPerFile=${maxOccPerFile}.`,
        remediation: "Exclude generated/data files or raise `limits.maxOccurrencesPerFile`.",
      });
    }

    for (const m of rawMatches) {
      if (coveredSpans.some((s) => m.charStart < s.end && m.charEnd > s.start)) {
        continue;
      }

      const ctx = classifyContext(text, m.charStart, m.charEnd, entry.fileKind, "content");
      const sub = computeReplacement(m, resolvedConfig.to, resolvedConfig.overrides, ctx.role);
      const preliminary = createOccurrence({
        kind: "content",
        file: entry.path,
        match: m,
        replacement: sub.replacement,
        context: ctx,
        surface: "identifier",
      });
      const adapterHint = adapter?.surfaceHint?.(preliminary, fileRole?.role);
      const surface = assignSurface(
        {
          file: entry.path,
          locationKind: "content",
          matchedText: m.text,
          context: ctx,
          ...(adapterHint ? { adapterHint } : {}),
        },
        surfaceCatalog,
      );
      const surfaced: Occurrence = { ...preliminary, surface };
      const evalRes = evaluatePolicy(surfaced, policy);
      const decided: Occurrence = { ...surfaced, decision: evalRes.decision };
      allOccurrences.push(decided);
      occurrenceDetails.set(decided.id, {
        occurrence: decided,
        policyTrace: evalRes.trace,
        winningRuleId: evalRes.winningRuleId,
      });
    }

    if (!LEGAL_FILE_RE.test(entry.path)) {
      const discovered = discoverPossibleMatches(
        text,
        resolvedConfig.from,
        resolvedConfig.to,
        rawMatches,
      );
      if (discovered.length > 0) {
        perFilePossibleMatches.push({ file: entry.path, matches: discovered });
      }
    }
  }

  const { renames: initialRenames } = computePathRenames(
    inventory.allPaths,
    matcher,
    resolvedConfig,
    policy,
    surfaceCatalog,
    allOccurrences,
    occurrenceDetails,
  );

  const applied = applyRecordedDecisions(allOccurrences, resolvedConfig.recordedDecisions);
  const finalOccurrences = applied.occurrences;

  for (const occ of finalOccurrences) {
    const existing = occurrenceDetails.get(occ.id);
    if (existing) {
      occurrenceDetails.set(occ.id, { ...existing, occurrence: occ });
    }
  }

  const clusters = buildClusters(finalOccurrences);
  const openReviewClusters = clusters.filter((c) => c.action === "review");

  const occById = new Map(finalOccurrences.map((o) => [o.id, o]));
  const renames = initialRenames.filter((r) =>
    r.occurrenceIds.every((id) => occById.get(id)?.decision?.action === "rewrite"),
  );

  const contentOccsByFile = new Map<string, Occurrence[]>();
  for (const occ of finalOccurrences) {
    if (occ.where.kind !== "content") continue;
    const list = contentOccsByFile.get(occ.where.file) ?? [];
    list.push(occ);
    contentOccsByFile.set(occ.where.file, list);
  }

  const files: PlanArtifact["files"][number][] = [];
  for (const [filePath, fileOccs] of [...contentOccsByFile.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const entry = fileEntriesByPath.get(filePath);
    if (!entry) continue;
    const fileText = entry.text ?? "";
    fileOccs.sort((a, b) => a.where.charStart - b.where.charStart);

    const edits: PlanArtifact["files"][number]["edits"][number][] = [];
    let minStart = 0;
    for (const occ of fileOccs) {
      if (occ.decision?.action === "rewrite" && occ.matched.replacement !== occ.matched.text) {
        const adjusted = adjustEnglishArticleEdit(
          fileText,
          {
            start: occ.where.charStart,
            end: occ.where.charEnd,
            replacement: occ.matched.replacement,
            occurrenceId: occ.id,
          },
          occ.matched.text,
          occ.context.role,
          minStart,
        );
        edits.push({
          start: adjusted.start,
          end: adjusted.end,
          replacement: adjusted.replacement,
          occurrenceId: occ.id,
        });
        minStart = Math.max(minStart, adjusted.end);
      } else {
        minStart = Math.max(minStart, occ.where.charEnd);
      }
    }

    if (edits.length > 0) {
      files.push({
        path: filePath,
        contentHash: entry.contentHash,
        edits,
      });
    }
  }

  const changedPaths: string[] = [
    ...files.map((f) => f.path),
    ...renames.flatMap((r) => [r.from, r.to]),
  ];
  const hasChangeInSubtree = (dirPrefix: string): boolean => {
    if (changedPaths.length === 0) return false;
    if (dirPrefix.length === 0) return true;
    const prefixWithSlash = `${dirPrefix}/`;
    return changedPaths.some((p) => p === dirPrefix || p.startsWith(prefixWithSlash));
  };

  const regenMap = new Map<string, RegenerateStep>();
  for (const entry of inventory.entries) {
    if (entry.isLockfile && entry.regenerateCmd && entry.regenerateCmd.length > 0) {
      const lastSlash = entry.path.lastIndexOf("/");
      const lockDir = lastSlash >= 0 ? entry.path.slice(0, lastSlash) : "";
      if (!hasChangeInSubtree(lockDir)) continue;
      const [command, ...args] = entry.regenerateCmd;
      if (!command) continue;
      regenMap.set(entry.path, {
        path: entry.path,
        command,
        args,
        reason: `Regenerate ${entry.lockfileEcosystem ?? "lockfile"} after manifest updates.`,
      });
    }
  }
  for (const step of adapterRegenerateSteps) {
    regenMap.set(step.path, step);
  }
  const regenerate = [...regenMap.values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );

  let hasPublishManifest = false;
  const rootPkg = fileEntriesByPath.get("package.json");
  if (rootPkg?.text && !/"private"\s*:\s*true/.test(rootPkg.text)) {
    hasPublishManifest = true;
  }

  const advisories: readonly Advisory[] = evaluateAdvisories({
    catalog: resolvedConfig.presetData.advisories,
    occurrences: finalOccurrences,
    inventory: inventory.entries,
    regenerateSteps: regenerate,
    staleDecisions: applied.stale,
    adapterSignals,
    acknowledgements: resolvedConfig.decisions.acknowledgements,
    hasPublishManifest,
  });

  let vcsInfo: { head: string | null; dirty: boolean } = { head: null, dirty: false };
  if (options.vcs) {
    const st = await options.vcs.status();
    vcsInfo = { head: st.head, dirty: st.dirty };
  }

  const bySurface: Record<string, number> = {};
  let rewritesCount = 0;
  let protectedCount = 0;
  let reviewCount = 0;
  for (const occ of finalOccurrences) {
    bySurface[occ.surface] = (bySurface[occ.surface] ?? 0) + 1;
    if (occ.decision?.action === "rewrite") rewritesCount++;
    else if (occ.decision?.action === "protect") protectedCount++;
    else reviewCount++;
  }

  const planBody = {
    schemaVersion: "1" as const,
    toolVersion: TOOL_VERSION,
    inputs: {
      configHash: resolvedConfig.configHash,
      decisionsHash: resolvedConfig.decisionsHash,
      presetHashes: resolvedConfig.presetData.presetHashes,
      treeHash: inventory.treeHash,
      vcs: vcsInfo,
    },
    files,
    renames,
    regenerate,
    review: openReviewClusters.map((c) => c.id),
    advisories: [...advisories],
    summary: {
      filesScanned: inventory.entries.length,
      filesChanged: files.length,
      renames: renames.length,
      occurrencesTotal: finalOccurrences.length,
      rewrites: rewritesCount,
      protected: protectedCount,
      review: reviewCount,
      reviewClusters: openReviewClusters.length,
      actionAdvisories: advisories.filter((a) => a.severity === "action" && a.status === "open")
        .length,
      bySurface,
    },
  };

  const planHash = computePlanHash(planBody);

  const plan: PlanArtifact = PlanArtifactSchema.parse({
    ...planBody,
    planHash,
  });

  reporter.emit({
    type: "stage:end",
    stage: "scan",
    durationMs: clock.nowMs() - scanStart,
    detail: `${finalOccurrences.length} occurrences, ${files.length} files changed, ${openReviewClusters.length} review clusters`,
  });

  const possibleMatches = aggregatePossibleMatches(perFilePossibleMatches);

  return {
    plan,
    resolvedConfig,
    inventory,
    occurrences: finalOccurrences,
    occurrenceDetails,
    clusters,
    openReviewClusters,
    staleDecisions: applied.stale,
    collisions,
    policyWarnings: policy.warnings,
    adapterDetections,
    possibleMatches,
    warnings,
  };
}
