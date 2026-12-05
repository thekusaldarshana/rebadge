/**
 * Shared MCP server helpers: repo-root path sandbox, nearest-match cluster IDs,
 * and structured JSON tool response envelopes (P7.05, P7.07).
 */
import { RebadgeError } from "@rebadge/core";
import { resolveWithinRoot } from "@rebadge/engine";

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min((dp[j] ?? 0) + 1, (dp[j - 1] ?? 0) + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n] ?? 0;
}

export function findNearestClusterIds(
  target: string,
  candidates: readonly string[],
  maxResults = 3,
): readonly string[] {
  return [...candidates]
    .map((id) => ({
      id,
      score: id.startsWith(target) ? 0 : levenshtein(target, id),
    }))
    .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
    .slice(0, maxResults)
    .map((x) => x.id);
}

export function safeRelPath(root: string, rel: string | undefined, fallback: string): string {
  const chosen = rel ?? fallback;
  resolveWithinRoot(root, chosen);
  return chosen;
}

export function okTool(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

export function errorTool(err: unknown) {
  const r =
    err instanceof RebadgeError
      ? err
      : new RebadgeError({
          code: "E_INTERNAL",
          message: err instanceof Error ? err.message : String(err),
          remediation: "Inspect the error message and retry with valid arguments.",
        });
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            ok: false,
            error: {
              code: r.code,
              message: r.message,
              remediation: r.remediation,
              retryable: r.retryable,
              docsAnchor: r.docsAnchor,
            },
          },
          null,
          2,
        ),
      },
    ],
  };
}
