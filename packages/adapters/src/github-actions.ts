/**
 * GitHub Actions adapter (P4.06):
 * Recognizes .github/workflows/*.yml|yaml and .github/actions/**.
 * Rewrites workflow/job display names while strictly routing `${{ secrets.* }}` and
 * `${{ vars.* }}` to `ci-secret` / `review` (never auto-rewritten) and emitting
 * `ci-secrets-and-vars` advisory signals.
 */
import { applyTextEdits, compileMatcher, computeReplacement, matchText } from "@rebadge/core";
import {
  decodeBytes,
  type AdapterDetection,
  type AdapterEditContext,
  type AdapterFileRole,
  type AdapterHook,
  type AdapterStructuredEdit,
  type FileSystem,
} from "@rebadge/engine";
import { lineNumberAt, lineSnippetAt } from "./json-helpers.js";

function isWorkflowFile(p: string): boolean {
  return p.startsWith(".github/workflows/") && (p.endsWith(".yml") || p.endsWith(".yaml"));
}

function isCompositeActionFile(p: string): boolean {
  return (
    p.startsWith(".github/actions/") && (p.endsWith("/action.yml") || p.endsWith("/action.yaml"))
  );
}

const SECRET_OR_VAR_RE = /\$\{\{\s*(secrets|vars)\.([A-Za-z0-9_]+)\s*\}\}/g;

export const githubActionsAdapter: AdapterHook = {
  id: "github-actions",

  async detect(_vfs: FileSystem, files: readonly string[]): Promise<AdapterDetection | null> {
    const workflows = files.filter((f) => isWorkflowFile(f) || isCompositeActionFile(f));
    if (workflows.length === 0) return null;
    return {
      adapterId: "github-actions",
      confidence: 0.98,
      evidence: workflows.slice(0, 10),
      suggestedPresets: ["github-actions"],
    };
  },

  async roles(_vfs: FileSystem, files: readonly string[]): Promise<readonly AdapterFileRole[]> {
    const out: AdapterFileRole[] = [];
    for (const f of files) {
      if (isWorkflowFile(f)) {
        out.push({ path: f, role: "github-workflow", adapterId: "github-actions" });
      } else if (isCompositeActionFile(f)) {
        out.push({ path: f, role: "github-action", adapterId: "github-actions" });
      }
    }
    return out;
  },

  async structuredEdits(ctx: AdapterEditContext): Promise<readonly AdapterStructuredEdit[]> {
    if (ctx.role !== "github-workflow" && ctx.role !== "github-action") return [];

    const matcher = compileMatcher(ctx.from);
    const edits: AdapterStructuredEdit[] = [];

    // 1. Protect / route `${{ secrets.* }}` and `${{ vars.* }}` to `ci-secret` + `review`
    SECRET_OR_VAR_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SECRET_OR_VAR_RE.exec(ctx.content)) !== null) {
      const fullMatch = m[0];
      const kind = m[1] ?? "secrets";
      const varName = m[2] ?? "";
      const brandMatches = matchText(varName, matcher);
      if (brandMatches.length === 0) continue;

      const innerEdits = brandMatches.map((bm) => ({
        start: bm.charStart,
        end: bm.charEnd,
        replacement: computeReplacement(bm, ctx.to).replacement,
      }));
      const proposedVar = applyTextEdits(varName, innerEdits);
      const proposedExpr = fullMatch.replace(varName, proposedVar);

      edits.push({
        start: m.index,
        end: m.index + fullMatch.length,
        matchedText: fullMatch,
        replacement: proposedExpr,
        surface: "ci-secret",
        structuredPath: `${kind}.${varName}`,
        action: "review",
        reason: `GitHub Actions ${kind}.${varName} lives in repository settings and must not be silently renamed`,
      });
    }

    return edits;
  },

  surfaceHint(occ, role) {
    if (role !== "github-workflow" && role !== "github-action") return undefined;
    const line = occ.context.lineText;
    if (/\$\{\{\s*(?:secrets|vars)\./.test(line)) {
      return "ci-secret";
    }
    if (/^\s*uses:\s*/.test(line)) {
      return "url-external";
    }
    return undefined;
  },

  async advisorySignals(vfs: FileSystem, files: readonly string[]) {
    const signals: { advisoryId: string; file: string; line: number; snippet: string }[] = [];
    for (const f of files.filter((p) => isWorkflowFile(p) || isCompositeActionFile(p))) {
      if (!(await vfs.exists(f))) continue;
      const decoded = decodeBytes(await vfs.readBytes(f));
      if (!decoded.text) continue;
      const text = decoded.text;

      SECRET_OR_VAR_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = SECRET_OR_VAR_RE.exec(text)) !== null) {
        signals.push({
          advisoryId: "ci-secrets-and-vars",
          file: f,
          line: lineNumberAt(text, m.index),
          snippet: lineSnippetAt(text, m.index),
        });
      }
    }
    return signals;
  },
};
