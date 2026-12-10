/**
 * Plan renderers: git-compatible unified diff, diff stat summaries, standalone PlanArtifact
 * diff rendering (ADR-0004), and Markdown summaries.
 */
import { applyTextEdits, sha256Hex } from "@rebadge/core";
import type { PlanArtifact } from "@rebadge/presets";
import { decodeBytes } from "./inventory.js";
import type { PlanBuildResult } from "./plan.js";
import type { FileSystem } from "./ports.js";

export interface PlanDiffOptions {
  readonly files?: readonly string[];
  readonly contextLines?: number;
  readonly maxLines?: number;
}

export interface FileDiffEntry {
  readonly path: string;
  readonly insertions: number;
  readonly deletions: number;
  readonly editCount: number;
  readonly drifted: boolean;
  readonly driftReason?: string;
  readonly unifiedDiff: string;
}

export interface PlanDiffStats {
  readonly filesChanged: number;
  readonly insertions: number;
  readonly deletions: number;
  readonly renames: number;
  readonly driftedFiles: number;
}

export interface PlanDiffResult {
  readonly planHash: string;
  readonly files: readonly FileDiffEntry[];
  readonly renames: readonly {
    readonly from: string;
    readonly to: string;
    readonly kind: "file" | "dir";
  }[];
  readonly stats: PlanDiffStats;
  readonly statSummary: string;
  readonly unifiedDiff: string;
  readonly truncated: boolean;
  readonly omittedLines: number;
}

interface DiffOp {
  readonly kind: "ctx" | "del" | "add";
  readonly line: string;
  readonly oldLine: number;
  readonly newLine: number;
}

function splitLinesPreservingLogical(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function groupAdjacentChanges(ops: readonly DiffOp[]): DiffOp[] {
  const out: DiffOp[] = [];
  let i = 0;
  while (i < ops.length) {
    const op = ops[i];
    if (!op) break;
    if (op.kind === "ctx") {
      out.push(op);
      i++;
      continue;
    }
    const dels: DiffOp[] = [];
    const adds: DiffOp[] = [];
    let minOld = op.oldLine;
    let minNew = op.newLine;
    while (i < ops.length && ops[i]?.kind !== "ctx") {
      const cur = ops[i];
      if (!cur) break;
      if (cur.oldLine < minOld) minOld = cur.oldLine;
      if (cur.newLine < minNew) minNew = cur.newLine;
      if (cur.kind === "del") dels.push(cur);
      else adds.push(cur);
      i++;
    }
    if (dels.length > 0) {
      const firstDel = dels[0];
      if (firstDel) {
        out.push({ ...firstDel, oldLine: minOld, newLine: minNew });
      }
      for (let d = 1; d < dels.length; d++) {
        const item = dels[d];
        if (item) out.push(item);
      }
      for (const item of adds) out.push(item);
    } else {
      for (const item of adds) out.push(item);
    }
  }
  return out;
}

function computeLineOps(beforeLines: readonly string[], afterLines: readonly string[]): DiffOp[] {
  // Fast O(N) path: rebrand edits almost always preserve line count.
  // Group contiguous changed lines into standard unified-diff `-` then `+` blocks.
  if (beforeLines.length === afterLines.length) {
    const ops: DiffOp[] = [];
    let i = 0;
    while (i < beforeLines.length) {
      const b = beforeLines[i] ?? "";
      const a = afterLines[i] ?? "";
      if (b === a) {
        ops.push({ kind: "ctx", line: b, oldLine: i + 1, newLine: i + 1 });
        i++;
      } else {
        const runStart = i;
        while (i < beforeLines.length && (beforeLines[i] ?? "") !== (afterLines[i] ?? "")) {
          i++;
        }
        for (let k = runStart; k < i; k++) {
          ops.push({
            kind: "del",
            line: beforeLines[k] ?? "",
            oldLine: k + 1,
            newLine: runStart + 1,
          });
        }
        for (let k = runStart; k < i; k++) {
          ops.push({ kind: "add", line: afterLines[k] ?? "", oldLine: i + 1, newLine: k + 1 });
        }
      }
    }
    return ops;
  }

  // Trim common prefix and suffix before running LCS on the changed middle window.
  let prefix = 0;
  const minLen = Math.min(beforeLines.length, afterLines.length);
  while (prefix < minLen && beforeLines[prefix] === afterLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ kind: "ctx", line: beforeLines[i] ?? "", oldLine: i + 1, newLine: i + 1 });
  }

  const bMid = beforeLines.slice(prefix, beforeLines.length - suffix);
  const aMid = afterLines.slice(prefix, afterLines.length - suffix);
  const m = bMid.length;
  const n = aMid.length;

  // Bounded DP table (up to 4M cells ~ 16 MB); fall back to block replacement for gigantic diffs.
  if (m * n <= 4_000_000) {
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (bMid[i] === aMid[j]) {
          dp[i * cols + j] = (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1;
        } else {
          const down = dp[(i + 1) * cols + j] ?? 0;
          const right = dp[i * cols + (j + 1)] ?? 0;
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (bMid[i] === aMid[j]) {
        ops.push({
          kind: "ctx",
          line: bMid[i] ?? "",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if ((dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + (j + 1)] ?? 0)) {
        ops.push({
          kind: "del",
          line: bMid[i] ?? "",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
      } else {
        ops.push({
          kind: "add",
          line: aMid[j] ?? "",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        j++;
      }
    }
    while (i < m) {
      ops.push({
        kind: "del",
        line: bMid[i] ?? "",
        oldLine: prefix + i + 1,
        newLine: prefix + j + 1,
      });
      i++;
    }
    while (j < n) {
      ops.push({
        kind: "add",
        line: aMid[j] ?? "",
        oldLine: prefix + i + 1,
        newLine: prefix + j + 1,
      });
      j++;
    }
  } else {
    for (let i = 0; i < m; i++) {
      ops.push({
        kind: "del",
        line: bMid[i] ?? "",
        oldLine: prefix + i + 1,
        newLine: prefix + 1,
      });
    }
    for (let j = 0; j < n; j++) {
      ops.push({
        kind: "add",
        line: aMid[j] ?? "",
        oldLine: prefix + m + 1,
        newLine: prefix + j + 1,
      });
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = beforeLines.length - suffix + k;
    const newIdx = afterLines.length - suffix + k;
    ops.push({
      kind: "ctx",
      line: beforeLines[oldIdx] ?? "",
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
    });
  }

  return groupAdjacentChanges(ops);
}

function buildFileUnifiedDiff(
  filePath: string,
  before: string,
  after: string,
  contextLines: number,
): { readonly unifiedDiff: string; readonly insertions: number; readonly deletions: number } {
  if (before === after) {
    return { unifiedDiff: "", insertions: 0, deletions: 0 };
  }
  const beforeLines = splitLinesPreservingLogical(before);
  const afterLines = splitLinesPreservingLogical(after);
  const ops = computeLineOps(beforeLines, afterLines);

  const changeIndices: number[] = [];
  let insertions = 0;
  let deletions = 0;
  for (let idx = 0; idx < ops.length; idx++) {
    const op = ops[idx];
    if (!op) continue;
    if (op.kind === "add") {
      insertions++;
      changeIndices.push(idx);
    } else if (op.kind === "del") {
      deletions++;
      changeIndices.push(idx);
    }
  }
  if (changeIndices.length === 0) {
    return { unifiedDiff: "", insertions: 0, deletions: 0 };
  }

  // Group nearby changes into merged hunks with `contextLines` of surrounding context.
  const ranges: [number, number][] = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  const lines: string[] = [
    `diff --git a/${filePath} b/${filePath}`,
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
  ];

  for (const [start, end] of ranges) {
    let oldStart = 0;
    let newStart = 0;
    let oldCount = 0;
    let newCount = 0;
    const body: string[] = [];

    for (let i = start; i <= end; i++) {
      const op = ops[i];
      if (!op) continue;
      if (oldStart === 0) oldStart = op.oldLine;
      if (newStart === 0) newStart = op.newLine;
      if (op.kind === "ctx") {
        oldCount++;
        newCount++;
        body.push(` ${op.line}`);
      } else if (op.kind === "del") {
        oldCount++;
        body.push(`-${op.line}`);
      } else {
        newCount++;
        body.push(`+${op.line}`);
      }
    }

    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    lines.push(...body);
  }

  return { unifiedDiff: lines.join("\n"), insertions, deletions };
}

function matchesFileFilter(filePath: string, filters?: readonly string[]): boolean {
  if (!filters || filters.length === 0) return true;
  return filters.some((f) => filePath === f || filePath.startsWith(f.endsWith("/") ? f : `${f}/`));
}

function buildStatSummary(
  files: readonly FileDiffEntry[],
  renames: readonly { readonly from: string; readonly to: string; readonly kind: "file" | "dir" }[],
  stats: PlanDiffStats,
): string {
  const lines: string[] = [];
  const maxPathLen = Math.min(
    60,
    files.reduce((acc, f) => Math.max(acc, f.path.length), 0),
  );

  for (const f of files) {
    const padded = f.path.padEnd(maxPathLen, " ");
    if (f.drifted) {
      lines.push(` ${padded} | DRIFT (${f.driftReason ?? "modified since plan"})`);
    } else {
      const total = f.insertions + f.deletions;
      const barUnits = Math.min(20, total);
      const plusCount = total > 0 ? Math.round((f.insertions / total) * barUnits) : 0;
      const minusCount = barUnits - plusCount;
      const bar = `${"+".repeat(plusCount)}${"-".repeat(minusCount)}`;
      lines.push(` ${padded} | ${String(total).padStart(4, " ")} ${bar}`);
    }
  }

  for (const r of renames) {
    lines.push(` ${r.from} => ${r.to} (rename ${r.kind})`);
  }

  const summaryParts = [
    `${stats.filesChanged} file${stats.filesChanged === 1 ? "" : "s"} changed`,
    `${stats.insertions} insertion${stats.insertions === 1 ? "" : "s"}(+)`,
    `${stats.deletions} deletion${stats.deletions === 1 ? "" : "s"}(-)`,
  ];
  if (stats.renames > 0) {
    summaryParts.push(`${stats.renames} rename${stats.renames === 1 ? "" : "s"}`);
  }
  if (stats.driftedFiles > 0) {
    summaryParts.push(`${stats.driftedFiles} drifted`);
  }
  lines.push(` ${summaryParts.join(", ")}`);
  return `${lines.join("\n")}\n`;
}

function assemblePlanDiffResult(
  planHash: string,
  fileEntries: readonly FileDiffEntry[],
  renames: readonly { readonly from: string; readonly to: string; readonly kind: "file" | "dir" }[],
  maxLines?: number,
): PlanDiffResult {
  let insertions = 0;
  let deletions = 0;
  let driftedFiles = 0;
  const blocks: string[] = [];

  for (const f of fileEntries) {
    insertions += f.insertions;
    deletions += f.deletions;
    if (f.drifted) driftedFiles++;
    if (f.unifiedDiff.length > 0) {
      blocks.push(f.unifiedDiff);
    } else if (f.drifted) {
      blocks.push(`# drift: ${f.path} (${f.driftReason ?? "changed on disk"})`);
    }
  }

  for (const r of renames) {
    blocks.push(
      [`diff --git a/${r.from} b/${r.to}`, `rename from ${r.from}`, `rename to ${r.to}`].join("\n"),
    );
  }

  const stats: PlanDiffStats = {
    filesChanged: fileEntries.length,
    insertions,
    deletions,
    renames: renames.length,
    driftedFiles,
  };

  const fullText = blocks.join("\n") + (blocks.length > 0 ? "\n" : "");
  let unifiedDiff = fullText;
  let truncated = false;
  let omittedLines = 0;

  if (maxLines !== undefined && maxLines > 0 && fullText.length > 0) {
    const allLines = fullText.split("\n");
    // Drop trailing empty line from final \n when counting lines
    const hasTrailingNl = allLines[allLines.length - 1] === "";
    const effectiveCount = hasTrailingNl ? allLines.length - 1 : allLines.length;
    if (effectiveCount > maxLines) {
      truncated = true;
      omittedLines = effectiveCount - maxLines;
      unifiedDiff = `${allLines.slice(0, maxLines).join("\n")}\n... (${omittedLines} more diff line(s) omitted)\n`;
    }
  }

  return {
    planHash,
    files: fileEntries,
    renames,
    stats,
    statSummary: buildStatSummary(fileEntries, renames, stats),
    unifiedDiff,
    truncated,
    omittedLines,
  };
}

/**
 * Compute a structured unified diff and stat summary directly from an in-memory `PlanBuildResult`.
 */
export function computePlanDiff(
  result: PlanBuildResult,
  options: PlanDiffOptions = {},
): PlanDiffResult {
  const contextLines = options.contextLines ?? 3;
  const entryMap = new Map(result.inventory.editableEntries.map((e) => [e.path, e]));
  const fileEntries: FileDiffEntry[] = [];

  for (const fileChange of result.plan.files) {
    if (!matchesFileFilter(fileChange.path, options.files)) continue;
    const entry = entryMap.get(fileChange.path);
    if (!entry?.text) continue;
    const before = entry.text;
    const after = applyTextEdits(before, fileChange.edits);
    if (before === after) continue;
    const built = buildFileUnifiedDiff(fileChange.path, before, after, contextLines);
    fileEntries.push({
      path: fileChange.path,
      insertions: built.insertions,
      deletions: built.deletions,
      editCount: fileChange.edits.length,
      drifted: false,
      unifiedDiff: built.unifiedDiff,
    });
  }

  const renames = result.plan.renames
    .filter(
      (r) => matchesFileFilter(r.from, options.files) || matchesFileFilter(r.to, options.files),
    )
    .map((r) => ({ from: r.from, to: r.to, kind: r.kind }));

  return assemblePlanDiffResult(result.plan.planHash, fileEntries, renames, options.maxLines);
}

/**
 * Compute a structured unified diff and stat summary from a standalone ADR-0004 `PlanArtifact`
 * by reading target files from `vfs` and checking content hashes for drift.
 */
export async function computePlanDiffFromArtifact(
  plan: PlanArtifact,
  vfs: FileSystem,
  options: PlanDiffOptions = {},
): Promise<PlanDiffResult> {
  const contextLines = options.contextLines ?? 3;
  const fileEntries: FileDiffEntry[] = [];

  for (const fileChange of plan.files) {
    if (!matchesFileFilter(fileChange.path, options.files)) continue;
    if (!(await vfs.exists(fileChange.path))) {
      fileEntries.push({
        path: fileChange.path,
        insertions: 0,
        deletions: 0,
        editCount: fileChange.edits.length,
        drifted: true,
        driftReason: "file no longer exists on disk",
        unifiedDiff: "",
      });
      continue;
    }

    const bytes = await vfs.readBytes(fileChange.path);
    const currentHash = sha256Hex(bytes);
    if (currentHash !== fileChange.contentHash) {
      fileEntries.push({
        path: fileChange.path,
        insertions: 0,
        deletions: 0,
        editCount: fileChange.edits.length,
        drifted: true,
        driftReason: `hash mismatch (expected ${fileChange.contentHash.slice(0, 12)}, got ${currentHash.slice(0, 12)})`,
        unifiedDiff: "",
      });
      continue;
    }

    const decoded = decodeBytes(bytes);
    if (decoded.text === undefined) {
      fileEntries.push({
        path: fileChange.path,
        insertions: 0,
        deletions: 0,
        editCount: fileChange.edits.length,
        drifted: true,
        driftReason: "file is no longer decodable as text",
        unifiedDiff: "",
      });
      continue;
    }

    const after = applyTextEdits(decoded.text, fileChange.edits);
    if (decoded.text === after) continue;
    const built = buildFileUnifiedDiff(fileChange.path, decoded.text, after, contextLines);
    fileEntries.push({
      path: fileChange.path,
      insertions: built.insertions,
      deletions: built.deletions,
      editCount: fileChange.edits.length,
      drifted: false,
      unifiedDiff: built.unifiedDiff,
    });
  }

  const renames = plan.renames
    .filter(
      (r) => matchesFileFilter(r.from, options.files) || matchesFileFilter(r.to, options.files),
    )
    .map((r) => ({ from: r.from, to: r.to, kind: r.kind }));

  return assemblePlanDiffResult(plan.planHash, fileEntries, renames, options.maxLines);
}

/**
 * Render a git-compatible unified diff for all content edits and renames in a plan.
 */
export function renderPlanDiff(result: PlanBuildResult, options?: PlanDiffOptions): string {
  return computePlanDiff(result, options).unifiedDiff;
}

/**
 * Render a Markdown summary of a plan (for PR descriptions / CI summaries).
 */
export function renderPlanMarkdown(result: PlanBuildResult): string {
  const { plan } = result;
  const lines: string[] = [
    `# Rebadge Plan \`${plan.planHash}\``,
    "",
    `- **Files scanned:** ${plan.summary.filesScanned}`,
    `- **Files changed:** ${plan.summary.filesChanged}`,
    `- **Renames:** ${plan.summary.renames}`,
    `- **Occurrences:** ${plan.summary.occurrencesTotal} (${plan.summary.rewrites} rewrite, ${plan.summary.protected} protected, ${plan.summary.review} review)`,
    `- **Open review clusters:** ${plan.summary.reviewClusters}`,
    `- **Open action advisories:** ${plan.summary.actionAdvisories}`,
    "",
  ];

  if (result.openReviewClusters.length > 0) {
    lines.push("## Open Review Clusters", "");
    for (const c of result.openReviewClusters) {
      lines.push(
        `- \`${c.id}\` (${c.surface}, ${c.occurrenceIds.length}x): \`${c.matchedText}\` — ${c.explanation.summary}`,
      );
    }
    lines.push("");
  }

  if (plan.advisories.length > 0) {
    lines.push("## Advisories", "");
    for (const a of plan.advisories) {
      lines.push(
        `- **[${a.severity.toUpperCase()}]** \`${a.id}\`${a.needsHuman ? " (needs-human)" : ""}: ${a.title} (${a.status})`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}
