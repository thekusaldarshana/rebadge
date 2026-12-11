/**
 * CLI output contract: JSON envelope v1, exit code mapping, NO_COLOR/non-TTY styling,
 * terminal sanitization, and progressive-disclosure human formatters (P3.05, P3.11).
 */
import {
  EXIT_CODES,
  RebadgeError,
  sanitizeTerminalText,
  type Cluster,
  type ExitCode,
  type RebadgeErrorCode,
} from "@rebadge/core";
import {
  JsonEnvelopeSchema,
  type Advisory,
  type JsonEnvelope,
  type Scorecard,
} from "@rebadge/presets";
import {
  TOOL_VERSION,
  type ExplainTargetResult,
  type PlanBuildResult,
  type PlanDiffResult,
  type ResolvedConfig,
  type SemanticHandoff,
  type VerifyResult,
} from "@rebadge/engine";

export interface NextAction {
  readonly command: string;
  readonly why: string;
}

export interface Styler {
  readonly enabled: boolean;
  bold(s: string): string;
  dim(s: string): string;
  green(s: string): string;
  yellow(s: string): string;
  red(s: string): string;
  cyan(s: string): string;
}

export function createStyler(enabled: boolean): Styler {
  const wrap = (code: string) => (s: string) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : s);
  return {
    enabled,
    bold: wrap("1"),
    dim: wrap("2"),
    green: wrap("32"),
    yellow: wrap("33"),
    red: wrap("31"),
    cyan: wrap("36"),
  };
}

export function errorCodeToExitCode(code: RebadgeErrorCode): ExitCode {
  switch (code) {
    case "E_REVIEW_REQUIRED":
      return EXIT_CODES.REVIEW_REQUIRED;
    case "E_VERIFY_FAILED":
      return EXIT_CODES.VERIFICATION_FAILED;
    case "E_PLAN_DRIFT":
      return EXIT_CODES.PLAN_DRIFT;
    case "E_ACTION_ADVISORIES":
      return EXIT_CODES.ACTION_ADVISORIES;
    case "E_INVALID_NAME":
    case "E_DUPLICATE_ALIAS":
    case "E_SELF_OVERLAP":
    case "E_UNSAFE_REGEX":
    case "E_AMBIGUOUS_POLICY":
    case "E_CONFIG_INVALID":
    case "E_CONFIG_NOT_FOUND":
    case "E_PRESET_NOT_FOUND":
    case "E_PLAN_NOT_FOUND":
    case "E_PLAN_INVALID":
    case "E_DIRTY_WORKTREE":
    case "E_PATH_ESCAPE":
    case "E_RENAME_COLLISION":
    case "E_UNKNOWN_CLUSTER":
    case "E_USAGE":
      return EXIT_CODES.USAGE_OR_CONFIG;
    case "E_APPLY_FAILED":
    case "E_UNDO_FAILED":
    case "E_SYNC_FAILED":
    case "E_INTERNAL":
      return EXIT_CODES.UNEXPECTED_ERROR;
  }
}

export function buildSuccessEnvelope<T>(
  kind: string,
  data: T,
  next: readonly NextAction[],
  warnings: readonly string[] = [],
): JsonEnvelope<T> {
  const raw = {
    schemaVersion: "1" as const,
    tool: { name: "rebadge" as const, version: TOOL_VERSION },
    ok: true,
    kind,
    data,
    next: [...next],
    warnings: [...warnings],
    error: null,
  };
  JsonEnvelopeSchema.parse(raw);
  return raw;
}

export function buildErrorEnvelope(
  kind: string,
  err: RebadgeError,
  next: readonly NextAction[] = [],
  warnings: readonly string[] = [],
): JsonEnvelope<null> {
  const raw = {
    schemaVersion: "1" as const,
    tool: { name: "rebadge" as const, version: TOOL_VERSION },
    ok: false,
    kind,
    data: null,
    next: [...next],
    warnings: [...warnings],
    error: {
      code: err.code,
      message: err.message,
      remediation: err.remediation,
      retryable: err.retryable,
      docsAnchor: err.docsAnchor,
    },
  };
  JsonEnvelopeSchema.parse(raw);
  return raw;
}

function appendNextLines(lines: string[], next: readonly NextAction[], s: Styler): void {
  if (next.length === 0) return;
  lines.push("");
  for (const item of next) {
    lines.push(`${s.bold("next:")} ${s.cyan(item.command)}  ${s.dim(`# ${item.why}`)}`);
  }
}

export function formatPlanSummary(
  result: PlanBuildResult,
  next: readonly NextAction[],
  s: Styler,
): string {
  const { plan, resolvedConfig, adapterDetections } = result;
  const lines: string[] = [];
  lines.push(
    `${s.bold("rebadge")} ${TOOL_VERSION}  ·  plan ${s.cyan(plan.planHash)}  ·  ${plan.summary.filesScanned} files scanned`,
  );
  lines.push("");
  if (adapterDetections.length > 0) {
    lines.push(
      `  ${s.dim("Detected")}      ${adapterDetections.map((a) => a.adapterId).join(" · ")}`,
    );
  }
  lines.push(
    `  ${s.dim("Brand")}         ${sanitizeTerminalText(resolvedConfig.from.name.display)} → ${s.bold(sanitizeTerminalText(resolvedConfig.to.name.display))}`,
  );
  lines.push(
    `  ${s.dim("Will rewrite")}  ${s.green(String(plan.summary.rewrites))} occurrences in ${plan.summary.filesChanged} files · rename ${plan.summary.renames} paths`,
  );
  lines.push(`  ${s.dim("Protected")}     ${plan.summary.protected} spans`);
  if (plan.summary.reviewClusters > 0) {
    lines.push(
      `  ${s.dim("Needs you")}     ${s.yellow(`${plan.summary.reviewClusters} clusters`)} (${plan.summary.review} occurrences)  → rebadge review`,
    );
  } else {
    lines.push(`  ${s.dim("Needs you")}     ${s.green("0 clusters")}`);
  }
  if (plan.summary.actionAdvisories > 0) {
    lines.push(
      `  ${s.dim("Heads up")}      ${s.yellow(`${plan.summary.actionAdvisories} action advisories`)}  → rebadge doctor`,
    );
  }
  if (plan.regenerate.length > 0) {
    lines.push(
      `  ${s.dim("Regenerate")}    ${plan.regenerate.length} lockfile(s) (opt-in via --regenerate)`,
    );
  }
  if (result.possibleMatches.length > 0) {
    lines.push(
      `  ${s.dim("Possible")}      ${s.cyan(`${result.possibleMatches.length} near-miss candidate(s)`)}  → rebadge discover`,
    );
  }
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatReviewList(
  clusters: readonly Cluster[],
  totalCount: number,
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  if (clusters.length === 0) {
    lines.push(s.green("No open review clusters."));
    appendNextLines(lines, next, s);
    return `${lines.join("\n")}\n`;
  }
  lines.push(
    `${s.bold("Open review clusters")} (${clusters.length} shown of ${totalCount} total):`,
  );
  lines.push("");
  for (const c of clusters) {
    lines.push(
      `  ${s.cyan(c.id)}  [${c.surface}]  ${c.occurrenceIds.length}x in ${c.files.length} file(s)  ${s.bold(sanitizeTerminalText(c.matchedText))}`,
    );
    lines.push(
      `    ${s.dim("Suggestion:")} ${c.explanation.suggestedAction} (${Math.round(c.explanation.confidence * 100)}%) — ${sanitizeTerminalText(c.explanation.summary)}`,
    );
  }
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatClusterDetail(
  cluster: Cluster,
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  lines.push(
    `${s.bold("Cluster")} ${s.cyan(cluster.id)}  [${cluster.surface}]  action=${cluster.action}`,
  );
  lines.push(`  Matched:     ${sanitizeTerminalText(cluster.matchedText)}`);
  lines.push(`  Pattern:     ${sanitizeTerminalText(cluster.normalizedPattern)}`);
  lines.push(
    `  Count:       ${cluster.occurrenceIds.length} occurrence(s) in ${cluster.files.length} file(s)`,
  );
  lines.push(
    `  Suggestion:  ${cluster.explanation.suggestedAction} (confidence ${Math.round(cluster.explanation.confidence * 100)}%, cue: ${cluster.explanation.ownershipCue})`,
  );
  lines.push(`  Summary:     ${sanitizeTerminalText(cluster.explanation.summary)}`);
  lines.push(`  If wrong:    ${sanitizeTerminalText(cluster.explanation.consequenceIfWrong)}`);
  lines.push("");
  lines.push("  Sample occurrences:");
  for (const sample of cluster.sampleSnippets) {
    lines.push(
      `    ${s.dim(`${sample.file}:${sample.line}`)}  ${sanitizeTerminalText(sample.snippet)}`,
    );
  }
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatDoctor(
  advisories: readonly Advisory[],
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  if (advisories.length === 0) {
    lines.push(s.green("Doctor: no advisories detected."));
    appendNextLines(lines, next, s);
    return `${lines.join("\n")}\n`;
  }
  lines.push(`${s.bold("Advisories")} (${advisories.length}):`);
  lines.push("");
  for (const a of advisories) {
    const sevBadge =
      a.severity === "action"
        ? s.red("[ACTION]")
        : a.severity === "warn"
          ? s.yellow("[WARN]  ")
          : s.dim("[INFO]  ");
    const humanTag = a.needsHuman ? s.yellow(" [needs-human]") : "";
    const statusTag = a.status === "acknowledged" ? s.green(" (acknowledged)") : "";
    lines.push(`  ${sevBadge} ${s.bold(a.id)}${humanTag}${statusTag} — ${a.title}`);
    lines.push(`    ${sanitizeTerminalText(a.summary)}`);
    lines.push(`    ${s.dim("Why:")} ${sanitizeTerminalText(a.why)}`);
    for (const ev of a.evidence.slice(0, 3)) {
      lines.push(
        `    ${s.dim(`${ev.file}${ev.line > 0 ? `:${ev.line}` : ""}`)}  ${sanitizeTerminalText(ev.snippet)}`,
      );
    }
    for (const rem of a.remediation.slice(0, 2)) {
      lines.push(`    ${s.cyan("Fix:")} ${sanitizeTerminalText(rem.step)}`);
    }
  }
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatVerify(verify: VerifyResult, next: readonly NextAction[], s: Styler): string {
  const lines: string[] = [];
  const badge = verify.ok ? s.green("PASS") : s.red("FAIL");
  lines.push(`${s.bold("Verify:")} ${badge}`);
  lines.push(`  Leftovers:          ${verify.leftovers.length}`);
  lines.push(`  Idempotent:         ${verify.idempotent ? "yes" : "no"}`);
  lines.push(`  Open review:        ${verify.openReviewCount}`);
  lines.push(`  Action advisories:  ${verify.actionAdvisoryCount}`);
  if (verify.adapterChecks.length > 0) {
    lines.push(
      `  Adapter checks:     ${verify.adapterChecks.filter((c) => c.passed).length}/${verify.adapterChecks.length} passed`,
    );
  }
  if (verify.oracle.ran) {
    lines.push(
      `  Oracle:             ${verify.oracle.passed ? s.green("PASS") : s.red("FAIL")} (${verify.oracle.durationMs} ms)`,
    );
  }
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatExplain(
  result: ExplainTargetResult,
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  if (result.kind === "not-found") {
    lines.push(
      s.yellow(`No occurrences or cluster found for "${sanitizeTerminalText(result.target)}".`),
    );
    appendNextLines(lines, next, s);
    return `${lines.join("\n")}\n`;
  }
  lines.push(
    `${s.bold("Explain")} (${result.kind}): ${s.cyan(sanitizeTerminalText(result.target))}`,
  );
  if (result.cluster) {
    lines.push(
      `  Cluster ${result.cluster.id} [${result.cluster.surface}] → ${result.cluster.action}`,
    );
  }
  for (const item of result.occurrences.slice(0, 10)) {
    const o = item.occurrence;
    lines.push("");
    lines.push(
      `  ${s.cyan(o.id)}  ${o.where.file}:${o.where.line}:${o.where.column}  "${sanitizeTerminalText(o.matched.text)}" → "${sanitizeTerminalText(o.matched.replacement)}"`,
    );
    lines.push(
      `    Surface: ${o.surface}  Role: ${o.context.role}  Decision: ${s.bold(o.decision?.action ?? "review")} (${o.decision?.source.kind ?? "default"}:${o.decision?.source.ref ?? "none"})`,
    );
    if (o.decision?.reason) {
      lines.push(`    Reason:  ${sanitizeTerminalText(o.decision.reason)}`);
    }
    if (item.winningRuleId) {
      lines.push(`    Rule:    ${item.winningRuleId}`);
    }
  }
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatConfigExplain(
  resolved: ResolvedConfig,
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  lines.push(`${s.bold("Effective Configuration")} (hash ${s.cyan(resolved.configHash)}):`);
  lines.push(`  source:     ${resolved.configPath ?? "<cli flags / zero-config>"}`);
  lines.push(
    `  from:       ${resolved.from.name.display} (words: ${resolved.from.name.words.join(", ")})`,
  );
  lines.push(
    `  to:         ${resolved.to.name.display} (words: ${resolved.to.name.words.join(", ")})`,
  );
  lines.push(`  presets:    ${resolved.presetData.presetIds.join(" → ")}`);
  lines.push(
    `  rules:      ${resolved.policyRules.length} total (${resolved.presetData.policyRules.length} preset + ${resolved.policyRules.length - resolved.presetData.policyRules.length} repo config)`,
  );
  lines.push(
    `  decisions:  ${resolved.decisions.decisions.length} recorded in ${resolved.decisionsPath}`,
  );
  lines.push(
    `  acks:       ${resolved.decisions.acknowledgements.length} advisory acknowledgement(s)`,
  );
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatEvaluate(
  scorecard: Scorecard,
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  const allPassed = scorecard.invariants.every((i) => i.passed);
  lines.push(
    `${s.bold("Evaluate")} ${scorecard.project}: ${allPassed ? s.green("PASS") : s.red("FAIL")} (${scorecard.metrics.wallTimeMs} ms, ${scorecard.metrics.peakRssMb} MB RSS)`,
  );
  for (const inv of scorecard.invariants) {
    lines.push(`  ${inv.passed ? s.green("✓") : s.red("✗")} ${inv.id} ${inv.name} — ${inv.detail}`);
  }
  lines.push(
    `  Metrics: ${scorecard.metrics.filesScanned} files, ${scorecard.metrics.occurrencesTotal} occurrences, ${scorecard.metrics.autoDecidedPct}% auto-decided, ${scorecard.metrics.leftovers} leftovers`,
  );
  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatUnifiedDiff(diffText: string, s: Styler): string {
  if (!diffText) return "";
  const hasTrailingNl = diffText.endsWith("\n");
  const rawLines = hasTrailingNl ? diffText.slice(0, -1).split("\n") : diffText.split("\n");
  const styled = rawLines.map((line) => {
    const safe = sanitizeTerminalText(line);
    if (safe.startsWith("diff --git ") || safe.startsWith("--- ") || safe.startsWith("+++ ")) {
      return s.bold(safe);
    }
    if (safe.startsWith("@@ ")) {
      return s.cyan(safe);
    }
    if (safe.startsWith("+")) {
      return s.green(safe);
    }
    if (safe.startsWith("-")) {
      return s.red(safe);
    }
    if (safe.startsWith("rename from ") || safe.startsWith("rename to ")) {
      return s.yellow(safe);
    }
    if (safe.startsWith("# drift:")) {
      return s.red(safe);
    }
    if (safe.startsWith("... (")) {
      return s.dim(safe);
    }
    return safe;
  });
  return styled.join("\n") + (hasTrailingNl ? "\n" : "");
}

export function formatDiffStat(diff: PlanDiffResult, s: Styler): string {
  if (diff.stats.filesChanged === 0 && diff.stats.renames === 0) {
    return `${s.green("No changes in plan.")}\n`;
  }
  const lines: string[] = [];
  const maxPathLen = Math.min(
    60,
    diff.files.reduce((acc, f) => Math.max(acc, f.path.length), 0),
  );
  for (const f of diff.files) {
    const padded = sanitizeTerminalText(f.path).padEnd(maxPathLen, " ");
    if (f.drifted) {
      lines.push(
        `  ${padded} | ${s.red(`DRIFT (${sanitizeTerminalText(f.driftReason ?? "changed on disk")})`)}`,
      );
    } else {
      const total = f.insertions + f.deletions;
      const barUnits = Math.min(20, total);
      const plusCount = total > 0 ? Math.round((f.insertions / total) * barUnits) : 0;
      const minusCount = barUnits - plusCount;
      const bar = `${s.green("+".repeat(plusCount))}${s.red("-".repeat(minusCount))}`;
      lines.push(`  ${padded} | ${String(total).padStart(4, " ")} ${bar}`);
    }
  }
  for (const r of diff.renames) {
    lines.push(
      `  ${s.yellow(`${sanitizeTerminalText(r.from)} => ${sanitizeTerminalText(r.to)}`)} ${s.dim(`(rename ${r.kind})`)}`,
    );
  }
  const summaryParts = [
    `${diff.stats.filesChanged} file${diff.stats.filesChanged === 1 ? "" : "s"} changed`,
    s.green(`${diff.stats.insertions} insertion${diff.stats.insertions === 1 ? "" : "s"}(+)`),
    s.red(`${diff.stats.deletions} deletion${diff.stats.deletions === 1 ? "" : "s"}(-)`),
  ];
  if (diff.stats.renames > 0) {
    summaryParts.push(
      s.yellow(`${diff.stats.renames} rename${diff.stats.renames === 1 ? "" : "s"}`),
    );
  }
  if (diff.stats.driftedFiles > 0) {
    summaryParts.push(s.red(`${diff.stats.driftedFiles} drifted`));
  }
  lines.push(`  ${summaryParts.join(", ")}`);
  return `${lines.join("\n")}\n`;
}

export function formatHandoff(
  handoff: SemanticHandoff,
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  const statusTag = handoff.verifiedClean
    ? s.green("MECHANICAL CLEAN")
    : s.yellow("MECHANICAL PENDING");
  lines.push(
    `${s.bold("Semantic Handoff:")} ${sanitizeTerminalText(handoff.from)} → ${s.bold(sanitizeTerminalText(handoff.to))}  [${statusTag}]  plan ${s.cyan(handoff.planHash)}`,
  );
  lines.push(
    `  ${s.dim("Already handled")}  ${handoff.alreadyHandled.filesScanned} files scanned · ${handoff.alreadyHandled.mechanicalRewritesPending} pending rewrites · ${handoff.alreadyHandled.protectedSpans} protected spans`,
  );

  if (handoff.mechanicalGate.openReviewClustersTotal > 0) {
    lines.push(
      `  ${s.yellow("Review gate")}     ${handoff.mechanicalGate.openReviewClustersTotal} open review cluster(s) → resolve with \`rebadge review\` / \`rebadge decide\``,
    );
  }
  if (handoff.untrackedAndIgnoredHits.length > 0) {
    lines.push("");
    lines.push(
      `${s.bold("Untracked / gitignored native files with old brand")} (${handoff.untrackedAndIgnoredHits.length}):`,
    );
    for (const hit of handoff.untrackedAndIgnoredHits.slice(0, 12)) {
      const loc = hit.sampleLine ? `:${hit.sampleLine}` : "";
      lines.push(
        `  [${hit.kind}] ${s.cyan(`${sanitizeTerminalText(hit.path)}${loc}`)} (${hit.matches} match(es))`,
      );
    }
  }
  if (handoff.brandWordFragments.length > 0) {
    lines.push("");
    lines.push(
      `${s.bold("Shortened brand word fragments")} (${handoff.brandWordFragments.length}):`,
    );
    for (const frag of handoff.brandWordFragments) {
      lines.push(
        `  ${s.yellow(sanitizeTerminalText(frag.word))}  (${frag.occurrences}x in ${frag.fileCount} file(s))`,
      );
      for (const sample of frag.samples.slice(0, 5)) {
        lines.push(
          `    ${s.dim(`${sanitizeTerminalText(sample.file)}:${sample.line}`)}  ${sanitizeTerminalText(sample.snippet)}`,
        );
      }
    }
  }
  if (handoff.upstreamRepoReferences.length > 0) {
    lines.push("");
    lines.push(
      `${s.bold("External repository references")} (${handoff.upstreamRepoReferences.length}):`,
    );
    for (const ref of handoff.upstreamRepoReferences.slice(0, 10)) {
      lines.push(
        `  ${s.cyan(sanitizeTerminalText(ref.url))}  (${ref.occurrences}x in ${ref.files.map((f) => sanitizeTerminalText(f)).join(", ")})`,
      );
    }
  }
  if (handoff.productCopyFiles.length > 0) {
    lines.push("");
    lines.push(`${s.bold("Targeted product copy files")} (${handoff.productCopyFiles.length}):`);
    for (const f of handoff.productCopyFiles.slice(0, 12)) {
      lines.push(`  [${f.category}] ${s.cyan(sanitizeTerminalText(f.path))}`);
      if (f.metadataFields && f.metadataFields.length > 0) {
        const preview = f.metadataFields
          .map((mf) => `${mf.field}=${sanitizeTerminalText(mf.value)}`)
          .join(" · ");
        lines.push(`    ${s.dim(preview)}`);
      }
    }
  }
  if (handoff.needsHumanAdvisories.length > 0) {
    lines.push("");
    lines.push(
      `${s.bold("Human identity decisions required")} (${handoff.needsHumanAdvisories.length}):`,
    );
    for (const adv of handoff.needsHumanAdvisories) {
      const badge = adv.status === "acknowledged" ? s.green("ack") : s.yellow("open");
      lines.push(`  ${s.cyan(adv.id)} [${badge}] ${sanitizeTerminalText(adv.title)}`);
    }
  }
  if (handoff.visualBrandAssets.length > 0) {
    lines.push("");
    lines.push(`${s.bold("Visual brand assets")} (${handoff.visualBrandAssets.length}):`);
    for (const asset of handoff.visualBrandAssets.slice(0, 10)) {
      lines.push(`  [${asset.kind}] ${sanitizeTerminalText(asset.path)}`);
    }
  }
  if (handoff.recommendedSteps.length > 0) {
    lines.push("");
    lines.push(s.bold("Recommended zero-redundancy checklist:"));
    for (const step of handoff.recommendedSteps) {
      lines.push(`  ${step.priority}. [${step.owner}] ${sanitizeTerminalText(step.action)}`);
    }
  }

  appendNextLines(lines, next, s);
  return `${lines.join("\n")}\n`;
}

export function formatErrorText(err: RebadgeError, s: Styler): string {
  const lines = [
    `${s.red(`Error [${err.code}]:`)} ${err.message}`,
    `${s.cyan("Fix:")} ${err.remediation}`,
    `${s.dim("Docs:")} ${err.docsAnchor}`,
  ];
  return `${lines.join("\n")}\n`;
}

export const HELP_TEXT = `rebadge ${TOOL_VERSION} — Safely rebrand cloned codebases and keep forks in sync with upstream.

Usage:
  rebadge "<Old Brand>" "<New Brand>"       Zero-config dry-run plan preview
  rebadge <command> [options]

Commands:
  init                Detect brand & ecosystems, write rebadge.jsonc, show plan summary
  scan                Inspect brand surfaces, detected ecosystems, and occurrences
  discover            Find non-canonical & near-miss brand variants (--accept, --apply, --kind)
  override <add|list> Manage custom exact match overrides in rebadge.jsonc (preserves comments)
  doctor [ack <id>]   Report advisories (exit 6 if action advisories open) or acknowledge one
  plan                Build canonical plan (--format summary|diff|json|md, --check, --out)
  diff                Preview git-compatible unified diff before applying (--plan, --stat, --path, --limit)
  review [list|show]  Inspect open review clusters (--limit, --cursor)
  decide <clusterId>  Record a durable decision (--as protect|rewrite --reason <text>)
  apply               Apply plan transactionally (--plan, --diff, --dry-run, --yes, --allow-open, --allow-dirty, --regenerate, --commit)
  verify              Verify zero leftovers, idempotence, adapter checks (--oracle, --strict)
  handoff             Emit compact semantic handoff packet for AI agents/humans (--out, --limit)
  undo                Restore working tree byte-for-byte from .rebadge/ledger/
  explain <target>    Show policy trace & provenance for a cluster, occurrence, or file[:line]
  config explain      Show effective layered configuration with provenance
  evaluate            Run non-destructive overlay conformance & scorecard check
  schema [name]       Print JSON Schema (config|decisions|plan|report|advisory|scorecard)
  agent-docs          Print AGENTS.md workflow snippet and MCP configuration
  skills <subcommand> Install, inspect, or remove the bundled agent skill (install|status|uninstall)
  sync <subcommand>   Upstream fork sync workflow (init|status|run|radar|abort)
  mcp                 Start MCP stdio server for AI coding agents

Global options:
  --json              Emit structured v1 JSON envelope
  --cwd <dir>         Target repository directory (default: current directory)
  --config <path>     Path to config file (default: rebadge.jsonc)
  --include-untracked Include untracked non-ignored files in git repositories
  --quiet             Suppress non-essential output
  --verbose           Emit stage timings to stderr
  --no-color          Disable ANSI colors (also honors NO_COLOR env var)
  --yes               Confirm non-interactively
  --help, -h          Show this help text
  --version, -v       Show version
`;

export const AGENT_DOCS_SNIPPET = `# Rebadge Agent Workflow (Zero-Redundancy Harness)

Let \`rebadge\` handle all deterministic/mechanical rebranding first, then use \`rebadge handoff --json\` (or \`rebadge_handoff\` via MCP) for the tiny remaining semantic pass. **Never** run global sed/find-replace and **never** redundantly grep for canonical old-brand variants after \`rebadge verify\` passes.

## Phase 1 — Deterministic Mechanical Rebrand (Zero AI Tokens Spent Editing)
1. \`rebadge scan --json\` — inspect brand surfaces, detected adapters, and possible matches (read-only).
2. \`rebadge discover --json\` — inspect non-canonical/near-miss variants; add desired ones via \`rebadge override add "<from>" "<to>"\` or \`rebadge discover --accept\`.
3. \`rebadge plan --json\` — build canonical plan and get \`planHash\` + open review clusters (pass \`--include-untracked\` if untracked source files exist).
4. \`rebadge review list --json\` / \`rebadge review show <clusterId> --json\` — inspect ambiguous clusters.
5. \`rebadge decide <clusterId> --as protect|rewrite --reason "<why>" --by agent --json\` — persist decisions.
6. \`rebadge doctor --json\` — review advisories; stop and ask a human for any \`needsHuman: true\` item (bundle IDs, signing keys, OAuth, domains).
7. \`rebadge diff --stat --json\` — preview exact diff before mutating disk.
8. \`rebadge apply --plan-hash <planHash> --yes --json\` — apply transactionally (lockfiles untouched unless \`--regenerate\`).
9. \`rebadge verify --json\` — confirm 0 leftovers and idempotence (use \`rebadge undo\` to revert byte-for-byte).

## Phase 2 — Targeted Semantic Finish (Single Bounded Packet)
10. \`rebadge handoff --json\` (or MCP \`rebadge_handoff\`) — returns ONE bounded packet containing ONLY what deterministic rewriting cannot decide:
    - \`brandWordFragments\`: shortened single-word brand nicknames (exact \`file:line\`)
    - \`upstreamRepoReferences\`: grandparent/external repository URLs in scripts, CI, and manifests
    - \`productCopyFiles\`: top-level README/AGENTS docs + inline manifest metadata (\`description\`, \`author\`, \`homepage\`)
    - \`untrackedAndIgnoredHits\`: untracked files & gitignored native mobile/desktop manifests (\`android/\`, \`ios/\`)
    - \`visualBrandAssets\` & \`needsHumanAdvisories\`: design assets and human-owned identity decisions
11. Edit ONLY the targeted files flagged in the handoff packet, present \`needsHumanAdvisories\` + \`visualBrandAssets\` to the human, and run project typecheck/tests.

## MCP Server Config

\`\`\`json
{
  "mcpServers": {
    "rebadge": {
      "command": "npx",
      "args": ["-y", "rebadge", "mcp"]
    }
  }
}
\`\`\`
`;
