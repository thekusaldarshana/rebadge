/**
 * Pure, ReDoS-safe POSIX glob matcher for @rebadge/core.
 * Supports `*`, `**`, `?`, `{a,b}`, and negation prefix `!`.
 * Works on POSIX forward-slash paths without Node runtime dependencies.
 */

export type GlobMatcher = (candidate: string) => boolean;

function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf("{");
  if (open === -1) return [pattern];
  let depth = 0;
  let close = -1;
  for (let i = open; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  if (close === -1) return [pattern];

  const prefix = pattern.slice(0, open);
  const suffix = pattern.slice(close + 1);
  const body = pattern.slice(open + 1, close);

  const parts: string[] = [];
  let current = "";
  let innerDepth = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "{") innerDepth += 1;
    else if (ch === "}") innerDepth -= 1;
    if (ch === "," && innerDepth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);

  const out: string[] = [];
  for (const part of parts) {
    for (const expanded of expandBraces(`${prefix}${part}${suffix}`)) {
      out.push(expanded);
    }
  }
  return out;
}

function matchSegment(patternSeg: string, pathSeg: string): boolean {
  let pi = 0;
  let si = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (si < pathSeg.length) {
    const pc = patternSeg[pi];
    if (pc === "?" || pc === pathSeg[si]) {
      pi += 1;
      si += 1;
    } else if (pc === "*") {
      starIdx = pi;
      matchIdx = si;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      si = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < patternSeg.length && patternSeg[pi] === "*") {
    pi += 1;
  }
  return pi === patternSeg.length;
}

function matchSegments(patSegs: readonly string[], pathSegs: readonly string[]): boolean {
  const m = patSegs.length;
  const n = pathSegs.length;
  // Iterative DP table: O(m * n), completely immune to exponential backtracking
  let prev = Array.from({ length: n + 1 }, () => false);
  prev[0] = true;

  for (let i = 1; i <= m; i++) {
    const curr = Array.from({ length: n + 1 }, () => false);
    const pat = patSegs[i - 1] ?? "";
    if (pat === "**") {
      curr[0] = prev[0] ?? false;
      for (let j = 1; j <= n; j++) {
        curr[j] = (prev[j] ?? false) || (curr[j - 1] ?? false);
      }
    } else {
      for (let j = 1; j <= n; j++) {
        if (prev[j - 1] && matchSegment(pat, pathSegs[j - 1] ?? "")) {
          curr[j] = true;
        }
      }
    }
    prev = curr;
  }
  return prev[n] ?? false;
}

/**
 * Compile a single glob pattern into a pure linear/DP matcher.
 */
export function compileGlob(pattern: string): GlobMatcher {
  const normalized = pattern.replaceAll("\\", "/").replace(/^\.\//, "");
  const negated = normalized.startsWith("!");
  const body = negated ? normalized.slice(1) : normalized;
  const expanded = expandBraces(body).map((p) => p.split("/").filter((s) => s.length > 0));

  return (candidate: string): boolean => {
    const normCand = candidate.replaceAll("\\", "/").replace(/^\.\//, "");
    const candSegs = normCand.split("/").filter((s) => s.length > 0);
    const matched = expanded.some((patSegs) => {
      if (patSegs.length === 1 && !body.includes("/")) {
        const lastSeg = candSegs[candSegs.length - 1] ?? "";
        return matchSegment(patSegs[0] ?? "", lastSeg);
      }
      return matchSegments(patSegs, candSegs);
    });
    return negated ? !matched : matched;
  };
}

/**
 * Compile a list of glob patterns (matches if any positive pattern matches and no negation excludes it).
 */
export function compileGlobList(patterns: readonly string[]): GlobMatcher {
  const positives: GlobMatcher[] = [];
  const negatives: GlobMatcher[] = [];
  for (const p of patterns) {
    if (p.startsWith("!")) {
      negatives.push(compileGlob(p.slice(1)));
    } else {
      positives.push(compileGlob(p));
    }
  }
  return (candidate: string): boolean => {
    if (positives.length === 0) return false;
    if (!positives.some((fn) => fn(candidate))) return false;
    if (negatives.some((fn) => fn(candidate))) return false;
    return true;
  };
}
