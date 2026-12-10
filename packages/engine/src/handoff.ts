/**
 * Token-efficient Semantic Handoff builder for AI agents and humans.
 *
 * Division of labor:
 * - Deterministic layer (`rebadge plan/apply/verify`) handles canonical brand rewrites,
 *   path renames, lockfile regeneration, English article grammar, and OSS protection.
 * - Semantic layer (`rebadge handoff`) produces a single bounded, zero-redundancy packet
 *   of ONLY the semantic, copy, visual, upstream, and untracked/ignored items that
 *   deterministic string rewriting cannot decide on its own.
 */
import { compileMatcher, generateForms, matchText, type BrandSpec } from "@rebadge/core";
import { decodeBytes } from "./inventory.js";
import { buildPlan, type BuildPlanOptions, type PlanBuildResult } from "./plan.js";
import type { FileSystem } from "./ports.js";

export interface BrandWordFragmentSample {
  readonly file: string;
  readonly line: number;
  readonly snippet: string;
}

export interface BrandWordFragmentHit {
  readonly word: string;
  readonly occurrences: number;
  readonly fileCount: number;
  readonly samples: readonly BrandWordFragmentSample[];
}

export interface ProductCopyMetadataField {
  readonly field: string;
  readonly value: string;
}

export interface ProductCopyFileEntry {
  readonly path: string;
  readonly category: "readme" | "agent-instructions" | "project-doc" | "manifest-metadata";
  readonly reason: string;
  readonly metadataFields?: readonly ProductCopyMetadataField[];
}

export interface UpstreamRepoRef {
  readonly host: string;
  readonly repo: string;
  readonly url: string;
  readonly occurrences: number;
  readonly files: readonly string[];
}

export interface VisualBrandAsset {
  readonly path: string;
  readonly kind: "icon" | "logo" | "splash" | "favicon" | "social-card" | "svg";
}

export interface UntrackedOrIgnoredBrandHit {
  readonly path: string;
  readonly kind: "untracked" | "ignored-native-file";
  readonly matches: number;
  readonly sampleLine?: number;
  readonly sampleSnippet?: string;
}

export interface HandoffReviewClusterSummary {
  readonly id: string;
  readonly surface: string;
  readonly matchedText: string;
  readonly occurrences: number;
  readonly suggestedAction: "rewrite" | "protect" | "review";
  readonly summary: string;
}

export interface HandoffAdvisorySummary {
  readonly id: string;
  readonly severity: "info" | "warn" | "action";
  readonly title: string;
  readonly why: string;
  readonly status: "open" | "acknowledged";
  readonly files: readonly string[];
}

export interface HandoffStep {
  readonly priority: number;
  readonly owner: "rebadge" | "agent" | "human";
  readonly action: string;
  readonly why: string;
}

export interface SemanticHandoff {
  readonly schemaVersion: "1";
  readonly from: string;
  readonly to: string;
  readonly planHash: string;
  readonly verifiedClean: boolean;
  readonly alreadyHandled: {
    readonly filesScanned: number;
    readonly mechanicalRewritesPending: number;
    readonly protectedSpans: number;
    readonly pathRenamesPending: number;
    readonly doNotRedundantlySearchFor: readonly string[];
  };
  readonly mechanicalGate: {
    readonly openReviewClustersTotal: number;
    readonly openReviewClusters: readonly HandoffReviewClusterSummary[];
    readonly possibleMatchesCount: number;
    readonly untrackedFilesSkippedCount: number;
    readonly untrackedFilesSample: readonly string[];
  };
  readonly brandWordFragments: readonly BrandWordFragmentHit[];
  readonly productCopyFiles: readonly ProductCopyFileEntry[];
  readonly upstreamRepoReferences: readonly UpstreamRepoRef[];
  readonly visualBrandAssets: readonly VisualBrandAsset[];
  readonly untrackedAndIgnoredHits: readonly UntrackedOrIgnoredBrandHit[];
  readonly needsHumanAdvisories: readonly HandoffAdvisorySummary[];
  readonly recommendedSteps: readonly HandoffStep[];
}

export interface BuildHandoffOptions extends BuildPlanOptions {
  readonly maxSamples?: number;
  readonly existingPlan?: PlanBuildResult;
}

const LEGAL_OR_CHANGELOG_RE =
  /(?:^|\/)(?:LICENSE|LICENCE|COPYING|NOTICE|PATENTS|THIRD_PARTY_NOTICES|CHANGELOG|CHANGES|HISTORY)(?:\.[^/]+)?$|(?:^|\/)\.changeset\/[^/]+\.md$/i;

const COMMON_BRAND_STOPWORDS = new Set(
  (
    "high low new old open free fast core base main next plus meta auto code data docs file home " +
    "info line link list live load make mode name node page path plan play port post prod pure " +
    "push read real repo rest root safe save scan seed send show side sign site size soft sort " +
    "spec spot star step stop sync task team tech term test text time tool tree true type unit " +
    "user util view wait walk wave work wrap zero zone cloud stack studio labs engine server " +
    "client agent model smart super ultra hyper micro macro multi prime first great light dark " +
    "blue green black white gold silver north south east west world global local build forge " +
    "craft works tools space pilot alpha beta delta omega sigma royal grand chief major minor " +
    "inner outer upper lower front back left right cross extra total final last prev init exec " +
    "eval auth with from into over under more less best good full deep wide long short small " +
    "large quick clean clear plain solid sharp swift rapid platform system systems service " +
    "services project network digital online mobile desktop native portal bridge center helper " +
    "runner worker common shared public simple modern direct remote secure shield stream metric " +
    "signal source target object module script config format schema parser router render editor " +
    "viewer reader writer loader finder search filter mapper driver plugin widget button window " +
    "screen canvas layout design styles themes assets images videos sounds tracks events states " +
    "stores models tables charts graphs boards panels sheets slides report review verify deploy " +
    "docker github gitlab ubuntu darwin python golang nodejs nextjs"
  ).split(" "),
);

const STANDARD_CI_ACTION_OWNERS = new Set(
  "actions github pnpm oven-sh astral-sh docker codecov softprops changesets dtolnay swatinem taiki-e determinatesystems peaceiris peter-evans dorny tj-actions google-github-actions aws-actions azure".split(
    " ",
  ),
);

const UPSTREAM_HIGH_SIGNAL_PATH_RE =
  /(?:^|\/)(?:package\.json|Cargo\.toml|pyproject\.toml|composer\.json|README(?:\.[^/]+)?|CONTRIBUTING(?:\.[^/]+)?|AGENTS\.md|CLAUDE\.md|CONTEXT\.md|Dockerfile(?:\.[^/]+)?|Makefile|Brewfile|\.changeset\/config\.json)$|^(?:\.github|scripts|bin|deploy|infra|packaging|homebrew|nix)\/|\.(?:sh|bash|zsh|ps1|rb|nix)$/i;

const REPO_URL_RE =
  /(?:https?:\/\/|git@)(github\.com|gitlab\.com|bitbucket\.org)[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/gi;

const NATIVE_DIR_CANDIDATE_FILES = [
  "app/build.gradle",
  "app/build.gradle.kts",
  "settings.gradle",
  "settings.gradle.kts",
  "app/src/main/AndroidManifest.xml",
  "app/src/main/res/values/strings.xml",
  "Podfile",
  "Info.plist",
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getLineInfo(
  text: string,
  index: number,
): { readonly line: number; readonly snippet: string } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  let lineEnd = index;
  while (
    lineEnd < text.length &&
    text.charCodeAt(lineEnd) !== 10 &&
    text.charCodeAt(lineEnd) !== 13
  ) {
    lineEnd++;
  }
  const raw = text.slice(lineStart, lineEnd).trim();
  const snippet = raw.length <= 140 ? raw : `${raw.slice(0, 137)}...`;
  return { line, snippet };
}

function parseOriginOwnerRepo(remoteUrl: string | null): string | null {
  if (!remoteUrl) return null;
  REPO_URL_RE.lastIndex = 0;
  const m = REPO_URL_RE.exec(remoteUrl);
  if (!m?.[2]) return null;
  return m[2].replace(/\.git$/i, "").toLowerCase();
}

function collectRareFromWords(from: BrandSpec, to: BrandSpec): readonly string[] {
  const toWordsLower = new Set(to.name.words.map((w) => w.toLowerCase()));
  const candidates = new Set<string>();

  const inspectName = (words: readonly string[]): void => {
    if (words.length < 2) return;
    for (const w of words) {
      const lower = w.toLowerCase();
      if (lower.length < 4) continue;
      if (COMMON_BRAND_STOPWORDS.has(lower)) continue;
      if (toWordsLower.has(lower)) continue;
      candidates.add(w);
    }
  };

  inspectName(from.name.words);
  for (const alias of from.aliases) {
    inspectName(alias.words);
  }

  return [...candidates].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

function classifyVisualAsset(
  filePath: string,
): "icon" | "logo" | "splash" | "favicon" | "social-card" | "svg" | null {
  const lower = filePath.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  if (/(?:^|[-_.])favicon(?:[-_.]|$)/.test(base) || base.endsWith(".ico")) {
    return "favicon";
  }
  if (/(?:^|[-_.])splash(?:[-_.]|$)/.test(base)) {
    return "splash";
  }
  if (/(?:og[-_]?image|social[-_]?card|twitter[-_]?card|banner)/.test(base)) {
    return "social-card";
  }
  if (/(?:^|[-_.])(?:logo|wordmark|brandmark|mascot)(?:[-_.]|$)/.test(base)) {
    return "logo";
  }
  if (
    base.endsWith(".icns") ||
    /(?:^|[-_.])(?:app[-_]?icon|ic_launcher|adaptive[-_]?icon|icon)(?:[-_.]|$)/.test(base)
  ) {
    if (/\.(?:png|jpg|jpeg|webp|svg|ico|icns|bmp)$/.test(base)) {
      return "icon";
    }
  }
  if (
    base.endsWith(".svg") &&
    /(?:^|\/)(?:assets|public|icons|images|img|static|resources|brand)\//.test(lower)
  ) {
    return "svg";
  }
  return null;
}

function extractManifestMetadata(
  filePath: string,
  text: string,
): readonly ProductCopyMetadataField[] {
  const fields: ProductCopyMetadataField[] = [];
  const lower = filePath.toLowerCase();

  if (lower.endsWith("package.json") || lower.endsWith("composer.json")) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      for (const key of ["name", "description", "homepage", "author"] as const) {
        const val = parsed[key];
        if (typeof val === "string" && val.trim().length > 0) {
          fields.push({ field: key, value: val.trim().slice(0, 160) });
        } else if (
          key === "author" &&
          val &&
          typeof val === "object" &&
          typeof (val as Record<string, unknown>)["name"] === "string"
        ) {
          fields.push({
            field: "author",
            value: String((val as Record<string, unknown>)["name"])
              .trim()
              .slice(0, 160),
          });
        }
      }
      const repo = parsed["repository"];
      if (typeof repo === "string" && repo.trim().length > 0) {
        fields.push({ field: "repository", value: repo.trim().slice(0, 160) });
      } else if (
        repo &&
        typeof repo === "object" &&
        typeof (repo as Record<string, unknown>)["url"] === "string"
      ) {
        fields.push({
          field: "repository",
          value: String((repo as Record<string, unknown>)["url"])
            .trim()
            .slice(0, 160),
        });
      }
    } catch {
      // Ignore malformed JSON manifests
    }
    return fields;
  }

  if (lower.endsWith("cargo.toml") || lower.endsWith("pyproject.toml")) {
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(name|description|homepage|repository)\s*=\s*"([^"]+)"/.exec(line);
      if (m?.[1] && m[2]) {
        fields.push({ field: m[1], value: m[2].trim().slice(0, 160) });
      }
    }
  }
  return fields;
}

async function discoverNativePlatformDirs(vfs: FileSystem): Promise<readonly string[]> {
  const dirs = new Set<string>();
  const topPlatformNames = new Set(["android", "ios"]);

  try {
    const rootEntries = await vfs.listDir("");
    for (const entry of rootEntries) {
      if (!entry.isDirectory || entry.isSymbolicLink) continue;
      if (topPlatformNames.has(entry.name)) {
        dirs.add(entry.name);
      } else if (entry.name === "apps" || entry.name === "packages" || entry.name === "mobile") {
        try {
          const subEntries = await vfs.listDir(entry.name);
          for (const sub of subEntries) {
            if (!sub.isDirectory || sub.isSymbolicLink) continue;
            const subPath = `${entry.name}/${sub.name}`;
            if (topPlatformNames.has(sub.name)) {
              dirs.add(subPath);
            } else {
              for (const plat of topPlatformNames) {
                const candidate = `${subPath}/${plat}`;
                if (await vfs.exists(candidate)) {
                  dirs.add(candidate);
                }
              }
            }
          }
        } catch {
          // Ignore unreadable subdirs
        }
      }
    }
  } catch {
    // Ignore unreadable root
  }

  return [...dirs].sort();
}

/**
 * Build a compact, deterministic, token-bounded Semantic Handoff packet for AI agents and humans.
 */
export async function buildSemanticHandoff(options: BuildHandoffOptions): Promise<SemanticHandoff> {
  const maxSamples = Math.max(1, Math.min(options.maxSamples ?? 10, 50));
  const planResult = options.existingPlan ?? (await buildPlan(options));
  const { plan, resolvedConfig, inventory, openReviewClusters, possibleMatches } = planResult;
  const matcher = compileMatcher(resolvedConfig.from, resolvedConfig.overrides);

  // 1. Canonical forms already handled mechanically (so agent does not waste tokens grepping them)
  const handledForms = new Set<string>();
  for (const form of generateForms(resolvedConfig.from.name).values()) {
    handledForms.add(form);
  }
  for (const alias of resolvedConfig.from.aliases) {
    handledForms.add(alias.display);
    handledForms.add(alias.joined);
  }

  // 2. Brand word fragments (rare words from multi-word `from` brand still remaining)
  const rareWords = collectRareFromWords(resolvedConfig.from, resolvedConfig.to);
  const brandWordFragments: BrandWordFragmentHit[] = [];

  if (rareWords.length > 0) {
    const nonLegalEntries = inventory.editableEntries.filter(
      (e) => !LEGAL_OR_CHANGELOG_RE.test(e.path),
    );
    const totalEditable = Math.max(1, nonLegalEntries.length);

    for (const word of rareWords) {
      const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(word)}(?![A-Za-z0-9])`, "gi");
      let occurrences = 0;
      const hitFiles = new Set<string>();
      const samples: BrandWordFragmentSample[] = [];

      for (const entry of nonLegalEntries) {
        const text = entry.text ?? "";
        if (!text) continue;
        // Fast lowercase substring pre-check before regex
        if (!text.toLowerCase().includes(word.toLowerCase())) continue;

        const fullMatches = matchText(text, matcher);
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          const start = m.index;
          const end = start + m[0].length;
          // Skip spans already matched by full `from` brand matcher
          if (fullMatches.some((fm) => start < fm.charEnd && end > fm.charStart)) {
            continue;
          }
          occurrences++;
          hitFiles.add(entry.path);
          if (samples.length < maxSamples) {
            const info = getLineInfo(text, start);
            samples.push({ file: entry.path, line: info.line, snippet: info.snippet });
          }
        }
      }

      // Suppress extreme generic-domain noise (>50% of all repo files AND >200 hits)
      if (occurrences > 0 && !(occurrences > 200 && hitFiles.size / totalEditable > 0.5)) {
        brandWordFragments.push({
          word,
          occurrences,
          fileCount: hitFiles.size,
          samples,
        });
      }
    }
  }

  // 3. Product copy files (high-leverage identity docs + manifest metadata excerpts)
  const productCopyFiles: ProductCopyFileEntry[] = [];
  const docFiles: ProductCopyFileEntry[] = [];
  const manifestFiles: ProductCopyFileEntry[] = [];

  for (const entry of inventory.editableEntries) {
    const p = entry.path;
    const base = p.slice(p.lastIndexOf("/") + 1);
    const baseLower = base.toLowerCase();
    const depth = p.split("/").length;

    if (depth <= 3 && /^readme(?:\.[^/]+)?$/i.test(base)) {
      docFiles.push({
        path: p,
        category: "readme",
        reason:
          "Product positioning, architecture overview, and links may still reflect the original product.",
      });
    } else if (
      depth <= 2 &&
      (baseLower === "agents.md" ||
        baseLower === "claude.md" ||
        baseLower === "context.md" ||
        baseLower === "llms.txt")
    ) {
      docFiles.push({
        path: p,
        category: "agent-instructions",
        reason:
          "Agent/contributor instructions often contain hardcoded workspace assumptions or product terminology.",
      });
    } else if (
      depth === 1 &&
      (baseLower === "contributing.md" ||
        baseLower === "security.md" ||
        baseLower === "code_of_conduct.md")
    ) {
      docFiles.push({
        path: p,
        category: "project-doc",
        reason: "Top-level project governance/contact links should match the new brand.",
      });
    } else if (
      depth <= 3 &&
      (baseLower === "package.json" ||
        baseLower === "cargo.toml" ||
        baseLower === "pyproject.toml" ||
        baseLower === "composer.json")
    ) {
      const metadataFields = extractManifestMetadata(p, entry.text ?? "");
      if (metadataFields.length > 0) {
        manifestFiles.push({
          path: p,
          category: "manifest-metadata",
          reason:
            "Verify description, author, homepage, and repository metadata match the new product.",
          metadataFields,
        });
      }
    }
  }

  docFiles.sort(
    (a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path),
  );
  manifestFiles.sort(
    (a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path),
  );
  productCopyFiles.push(...docFiles.slice(0, 15), ...manifestFiles.slice(0, 20));

  // 4. Upstream external repository references (surfaces multi-generation upstream forks)
  const originRepo = options.vcs
    ? parseOriginOwnerRepo(await options.vcs.remoteUrl("origin"))
    : null;
  const repoRefMap = new Map<
    string,
    { host: string; repo: string; url: string; occurrences: number; files: Set<string> }
  >();

  for (const entry of inventory.editableEntries) {
    if (LEGAL_OR_CHANGELOG_RE.test(entry.path)) continue;
    if (!UPSTREAM_HIGH_SIGNAL_PATH_RE.test(entry.path)) continue;
    const text = entry.text ?? "";
    if (!text) continue;

    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const isActionUsesLine = /^\s*-?\s*uses:\s*/i.test(line);
      REPO_URL_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = REPO_URL_RE.exec(line)) !== null) {
        const host = (m[1] ?? "").toLowerCase();
        const rawRepo = (m[2] ?? "").replace(/\.git$/i, "").replace(/[.,;:'")\]}>]+$/, "");
        if (!rawRepo.includes("/")) continue;
        const [owner = "", name = ""] = rawRepo.split("/");
        if (!owner || !name) continue;
        const normalizedRepo = `${owner}/${name}`;
        const lowerRepo = normalizedRepo.toLowerCase();

        if (originRepo && lowerRepo === originRepo) continue;
        if (isActionUsesLine && STANDARD_CI_ACTION_OWNERS.has(owner.toLowerCase())) continue;

        const key = `${host}/${lowerRepo}`;
        const existing = repoRefMap.get(key);
        if (existing) {
          existing.occurrences++;
          existing.files.add(entry.path);
        } else {
          repoRefMap.set(key, {
            host,
            repo: normalizedRepo,
            url: `https://${host}/${normalizedRepo}`,
            occurrences: 1,
            files: new Set([entry.path]),
          });
        }
      }
    }
  }

  const upstreamRepoReferences: UpstreamRepoRef[] = [...repoRefMap.values()]
    .sort((a, b) => b.occurrences - a.occurrences || a.repo.localeCompare(b.repo))
    .slice(0, 20)
    .map((r) => ({
      host: r.host,
      repo: r.repo,
      url: r.url,
      occurrences: r.occurrences,
      files: [...r.files].sort().slice(0, 5),
    }));

  // 5. Visual brand assets
  const visualBrandAssets: VisualBrandAsset[] = [];
  for (const relPath of inventory.allPaths) {
    const kind = classifyVisualAsset(relPath);
    if (kind) {
      visualBrandAssets.push({ path: relPath, kind });
      if (visualBrandAssets.length >= 30) break;
    }
  }

  // 6. Untracked non-ignored files & gitignored native platform manifests containing old brand
  const untrackedAndIgnoredHits: UntrackedOrIgnoredBrandHit[] = [];
  const allPathsSet = new Set(inventory.allPaths);

  for (const relPath of inventory.untrackedSkipped.slice(0, 50)) {
    try {
      const st = await options.vfs.lstat(relPath);
      if (!st.isFile || st.size > 262_144) continue;
      const decoded = decodeBytes(await options.vfs.readBytes(relPath));
      if (!decoded.text) continue;
      const hits = matchText(decoded.text, matcher);
      if (hits.length > 0 && hits[0]) {
        const info = getLineInfo(decoded.text, hits[0].charStart);
        untrackedAndIgnoredHits.push({
          path: relPath,
          kind: "untracked",
          matches: hits.length,
          sampleLine: info.line,
          sampleSnippet: info.snippet,
        });
      }
    } catch {
      // Ignore unreadable untracked file
    }
    if (untrackedAndIgnoredHits.length >= 30) break;
  }

  if (untrackedAndIgnoredHits.length < 30) {
    const nativeDirs = await discoverNativePlatformDirs(options.vfs);
    for (const dir of nativeDirs) {
      for (const candidate of NATIVE_DIR_CANDIDATE_FILES) {
        const relPath = `${dir}/${candidate}`;
        if (allPathsSet.has(relPath)) continue;
        if (!(await options.vfs.exists(relPath))) continue;
        try {
          const st = await options.vfs.lstat(relPath);
          if (!st.isFile || st.size > 262_144) continue;
          const decoded = decodeBytes(await options.vfs.readBytes(relPath));
          if (!decoded.text) continue;
          const hits = matchText(decoded.text, matcher);
          if (hits.length > 0 && hits[0]) {
            const info = getLineInfo(decoded.text, hits[0].charStart);
            untrackedAndIgnoredHits.push({
              path: relPath,
              kind: "ignored-native-file",
              matches: hits.length,
              sampleLine: info.line,
              sampleSnippet: info.snippet,
            });
          }
        } catch {
          // Ignore unreadable native file
        }
        if (untrackedAndIgnoredHits.length >= 30) break;
      }
      if (untrackedAndIgnoredHits.length >= 30) break;
    }
  }

  // 7. Identity-class advisories requiring human decisions
  const needsHumanAdvisories: HandoffAdvisorySummary[] = plan.advisories
    .filter((a) => a.needsHuman)
    .map((a) => ({
      id: a.id,
      severity: a.severity,
      title: a.title,
      why: a.why,
      status: a.status,
      files: [...new Set(a.evidence.map((e) => e.file))].slice(0, 5),
    }));

  // 8. Ordered minimal-token checklist
  const recommendedSteps: HandoffStep[] = [];
  let priority = 1;

  if (openReviewClusters.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "rebadge",
      action: `Resolve ${openReviewClusters.length} open review cluster(s) with \`rebadge review list\` + \`rebadge decide\``,
      why: "Settle ambiguous external URLs/emails/packages deterministically before manual edits.",
    });
  }

  if (plan.summary.filesChanged > 0 || plan.summary.renames > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "rebadge",
      action: `Apply pending deterministic plan (${plan.summary.rewrites} rewrites in ${plan.summary.filesChanged} file(s), ${plan.summary.renames} rename(s)) via \`rebadge apply --plan-hash ${plan.planHash}\``,
      why: "Let rebadge handle all mechanical edits transactionally instead of spending AI tokens.",
    });
  }

  const untrackedHits = untrackedAndIgnoredHits.filter((h) => h.kind === "untracked");
  const ignoredNativeHits = untrackedAndIgnoredHits.filter((h) => h.kind === "ignored-native-file");
  if (untrackedHits.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "rebadge",
      action: `Re-run \`rebadge plan --include-untracked\` / \`rebadge apply --include-untracked\` (${untrackedHits.length} untracked file(s) still contain "${resolvedConfig.from.name.display}")`,
      why: "Git-tracked scans skip untracked files by default; --include-untracked fixes them mechanically.",
    });
  }
  if (ignoredNativeHits.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "agent",
      action: `Regenerate or update ${ignoredNativeHits.length} gitignored native project file(s) (e.g. \`expo prebuild --clean\` or edit Android/iOS manifests listed in untrackedAndIgnoredHits)`,
      why: "Gitignored native directories are excluded from git ls-files and retain old package/app IDs.",
    });
  }

  const openHumanAdvisories = needsHumanAdvisories.filter((a) => a.status === "open");
  if (openHumanAdvisories.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "human",
      action: `Confirm ${openHumanAdvisories.length} identity-class advisory(ies): ${openHumanAdvisories.map((a) => a.id).join(", ")}`,
      why: "Bundle IDs, signing keys, OAuth clients, domains, and update feeds must be explicitly confirmed by a human.",
    });
  }

  if (brandWordFragments.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "agent",
      action: `Review ${brandWordFragments.length} shortened brand word fragment(s) (${brandWordFragments.map((f) => `"${f.word}" (${f.occurrences}x)`).join(", ")}) at the exact file:line locations in brandWordFragments`,
      why: "Shortened single-word references from a multi-word brand require semantic judgment to distinguish prose nicknames from unrelated English words.",
    });
  }

  if (upstreamRepoReferences.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "agent",
      action: `Verify ${upstreamRepoReferences.length} external repository URL(s) in upstreamRepoReferences (scripts, CI workflows, manifests)`,
      why: "Multi-generation forks can retain grandparent repository URLs that never matched the immediate `from` brand name.",
    });
  }

  if (productCopyFiles.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "agent",
      action: `Update product positioning & copy in the ${productCopyFiles.length} targeted file(s) in productCopyFiles (do NOT re-grep the repo for "${resolvedConfig.from.name.display}")`,
      why: "Manifest descriptions, README positioning, and AGENTS.md workspace assumptions require semantic editing.",
    });
  }

  if (visualBrandAssets.length > 0) {
    recommendedSteps.push({
      priority: priority++,
      owner: "human",
      action: `Replace ${visualBrandAssets.length} visual brand asset(s) listed in visualBrandAssets (icons, logos, splash screens, favicons)`,
      why: "Binary/vector design assets cannot be text-rewritten.",
    });
  }

  const verifiedClean =
    plan.files.length === 0 &&
    plan.renames.length === 0 &&
    openReviewClusters.length === 0 &&
    untrackedHits.length === 0;

  return {
    schemaVersion: "1",
    from: resolvedConfig.from.name.display,
    to: resolvedConfig.to.name.display,
    planHash: plan.planHash,
    verifiedClean,
    alreadyHandled: {
      filesScanned: plan.summary.filesScanned,
      mechanicalRewritesPending: plan.summary.rewrites,
      protectedSpans: plan.summary.protected,
      pathRenamesPending: plan.summary.renames,
      doNotRedundantlySearchFor: [...handledForms].sort(),
    },
    mechanicalGate: {
      openReviewClustersTotal: openReviewClusters.length,
      openReviewClusters: openReviewClusters.slice(0, 20).map((c) => ({
        id: c.id,
        surface: c.surface,
        matchedText: c.matchedText,
        occurrences: c.occurrenceIds.length,
        suggestedAction: c.explanation.suggestedAction,
        summary: c.explanation.summary,
      })),
      possibleMatchesCount: possibleMatches.length,
      untrackedFilesSkippedCount: inventory.untrackedSkipped.length,
      untrackedFilesSample: inventory.untrackedSkipped.slice(0, 10),
    },
    brandWordFragments,
    productCopyFiles,
    upstreamRepoReferences,
    visualBrandAssets,
    untrackedAndIgnoredHits,
    needsHumanAdvisories,
    recommendedSteps,
  };
}
