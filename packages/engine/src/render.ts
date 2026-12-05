/**
 * Plan renderers: git-compatible unified diff and Markdown summaries.
 */
import { applyTextEdits } from "@rebadge/core";
import type { PlanBuildResult } from "./plan.js";

/**
 * Render a concise, git-compatible unified diff for all content edits and renames in a plan.
 */
export function renderPlanDiff(result: PlanBuildResult): string {
  const chunks: string[] = [];
  const entryMap = new Map(result.inventory.editableEntries.map((e) => [e.path, e]));

  for (const fileChange of result.plan.files) {
    const entry = entryMap.get(fileChange.path);
    if (!entry?.text) continue;
    const before = entry.text;
    const after = applyTextEdits(before, fileChange.edits);
    if (before === after) continue;

    const beforeLines = before.split(/\r?\n/);
    const afterLines = after.split(/\r?\n/);
    chunks.push(`--- a/${fileChange.path}`);
    chunks.push(`+++ b/${fileChange.path}`);

    const maxLines = Math.max(beforeLines.length, afterLines.length);
    let i = 0;
    while (i < maxLines) {
      if (beforeLines[i] === afterLines[i]) {
        i++;
        continue;
      }
      const hunkStart = Math.max(0, i - 2);
      let hunkEnd = i;
      while (hunkEnd < maxLines && beforeLines[hunkEnd] !== afterLines[hunkEnd]) {
        hunkEnd++;
      }
      const contextEnd = Math.min(maxLines, hunkEnd + 2);
      chunks.push(
        `@@ -${hunkStart + 1},${contextEnd - hunkStart} +${hunkStart + 1},${contextEnd - hunkStart} @@`,
      );
      for (let j = hunkStart; j < contextEnd; j++) {
        const bLine = beforeLines[j];
        const aLine = afterLines[j];
        if (bLine === aLine && bLine !== undefined) {
          chunks.push(` ${bLine}`);
        } else {
          if (bLine !== undefined) chunks.push(`-${bLine}`);
          if (aLine !== undefined) chunks.push(`+${aLine}`);
        }
      }
      i = contextEnd;
    }
  }

  for (const r of result.plan.renames) {
    chunks.push(`# rename (${r.kind}): ${r.from} -> ${r.to}`);
  }

  return chunks.join("\n") + (chunks.length > 0 ? "\n" : "");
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
