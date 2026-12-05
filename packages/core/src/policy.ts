/**
 * Pure declarative policy engine with specificity ordering, ambiguity linting,
 * ReDoS regex safety checks, and full decision traces (P1.08, P8.02).
 */
import { RebadgeError } from "./errors.js";
import { compileGlobList, type GlobMatcher } from "./glob.js";
import type {
  ContextRole,
  Decision,
  DecisionAction,
  FileKind,
  Occurrence,
  Provenance,
  SurfaceId,
} from "./occurrence.js";
import type { CompiledSurfaceCatalog } from "./surface.js";

export interface PolicyRuleWhen {
  readonly paths?: readonly string[];
  readonly fileKinds?: readonly FileKind[];
  readonly surfaces?: readonly SurfaceId[];
  readonly roles?: readonly ContextRole[];
  readonly text?: string;
  readonly textRegex?: string;
  readonly lineContains?: string;
  readonly lineRegex?: string;
  readonly nameRefs?: readonly string[];
  readonly referenceLike?: boolean;
}

export interface PolicyRule {
  readonly id: string;
  readonly description?: string;
  readonly source: Provenance;
  readonly when: PolicyRuleWhen;
  readonly then: {
    readonly action: DecisionAction;
    readonly reason?: string;
  };
  readonly explicitPriority?: number;
}

export interface PolicyWarning {
  readonly code: "ambiguous-overlap";
  readonly ruleA: string;
  readonly ruleB: string;
  readonly specificity: number;
  readonly message: string;
}

export interface PolicyTraceEntry {
  readonly ruleId: string;
  readonly source: Provenance;
  readonly matched: boolean;
  readonly specificity: number;
  readonly action: DecisionAction;
}

export interface PolicyEvaluation {
  readonly decision: Decision;
  readonly winningRuleId: string | null;
  readonly specificity: number;
  readonly trace: readonly PolicyTraceEntry[];
}

export interface SafeRegexCheckResult {
  readonly safe: boolean;
  readonly reason?: string;
}

const MAX_REGEX_LENGTH = 512;

/**
 * Static safety check against common catastrophic-backtracking (ReDoS) regex constructs.
 * Rejects nested quantifiers (e.g. `(a+)+`, `(.+)*`), backreferences, and oversized patterns.
 */
export function validateSafeRegex(pattern: string): SafeRegexCheckResult {
  if (pattern.length > MAX_REGEX_LENGTH) {
    return {
      safe: false,
      reason: `Regex exceeds maximum length of ${MAX_REGEX_LENGTH} characters.`,
    };
  }
  // Reject backreferences (\1 .. \9) which can cause NP-hard backtracking
  if (/\\[1-9]/.test(pattern)) {
    return { safe: false, reason: "Backreferences (\\1..\\9) are disallowed in policy regexes." };
  }
  // Detect nested quantifiers on groups: e.g., (a+)+, (a*)*, (a|aa)+, ([^x]+){2,}
  let depth = 0;
  const groupHasQuantifier: boolean[] = [];
  let inCharClass = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] ?? "";
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      groupHasQuantifier.push(false);
    } else if (ch === ")") {
      const innerHadQuant = groupHasQuantifier.pop() ?? false;
      depth = Math.max(0, depth - 1);
      const next = pattern[i + 1] ?? "";
      const groupQuantified = next === "+" || next === "*" || next === "{";
      if (innerHadQuant && groupQuantified) {
        return {
          safe: false,
          reason: "Nested quantifier inside repeated group can cause catastrophic backtracking.",
        };
      }
      if ((innerHadQuant || groupQuantified) && groupHasQuantifier.length > 0) {
        groupHasQuantifier[groupHasQuantifier.length - 1] = true;
      }
    } else if ((ch === "+" || ch === "*" || ch === "{") && depth > 0) {
      if (groupHasQuantifier.length > 0) {
        groupHasQuantifier[groupHasQuantifier.length - 1] = true;
      }
    }
  }

  try {
    // Verify valid JS syntax
    new RegExp(pattern);
  } catch (err) {
    return {
      safe: false,
      reason: `Invalid regular expression syntax: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return { safe: true };
}

/**
 * Compute deterministic specificity score for a PolicyRule.
 * More constrained selectors score higher; user/agent rules get a layer boost over preset rules.
 */
export function computeRuleSpecificity(rule: PolicyRule): number {
  let score = rule.explicitPriority ?? 0;
  const w = rule.when;
  if (w.text !== undefined) score += 100;
  if (w.textRegex !== undefined) score += 80;
  if (w.lineContains !== undefined) score += 70;
  if (w.lineRegex !== undefined) score += 60;
  if (w.paths && w.paths.length > 0) score += 50;
  if (w.nameRefs && w.nameRefs.length > 0) score += 40;
  if (w.surfaces && w.surfaces.length > 0) score += 30;
  if (w.roles && w.roles.length > 0) score += 20;
  if (w.fileKinds && w.fileKinds.length > 0) score += 15;
  if (w.referenceLike !== undefined) score += 10;

  // Provenance layer boost: user/agent decision > repo policy-rule > preset > default
  if (rule.source.kind === "user-decision" || rule.source.kind === "agent-decision") {
    score += 1000;
  } else if (rule.source.kind === "policy-rule") {
    score += 500;
  } else if (rule.source.kind === "adapter") {
    score += 300;
  } else if (rule.source.kind === "preset") {
    score += 100;
  }
  return score;
}

interface CompiledPolicyRule {
  readonly rule: PolicyRule;
  readonly specificity: number;
  readonly orderIndex: number;
  readonly pathMatcher: GlobMatcher | undefined;
  readonly textRegex: RegExp | undefined;
  readonly lineRegex: RegExp | undefined;
}

export interface CompiledPolicy {
  readonly rules: readonly CompiledPolicyRule[];
  readonly warnings: readonly PolicyWarning[];
  readonly surfaceCatalog: CompiledSurfaceCatalog | undefined;
}

function selectorKey(rule: PolicyRule): string {
  const w = rule.when;
  return JSON.stringify({
    paths: w.paths ? [...w.paths].sort() : undefined,
    fileKinds: w.fileKinds ? [...w.fileKinds].sort() : undefined,
    surfaces: w.surfaces ? [...w.surfaces].sort() : undefined,
    roles: w.roles ? [...w.roles].sort() : undefined,
    text: w.text,
    textRegex: w.textRegex,
    lineContains: w.lineContains,
    lineRegex: w.lineRegex,
    nameRefs: w.nameRefs ? [...w.nameRefs].sort() : undefined,
    referenceLike: w.referenceLike,
  });
}

/**
 * Lint policy rules for ambiguous equal-specificity overlaps with conflicting actions.
 */
export function lintPolicy(rules: readonly PolicyRule[]): readonly PolicyWarning[] {
  const warnings: PolicyWarning[] = [];
  const specs = rules.map((r) => ({
    rule: r,
    specificity: computeRuleSpecificity(r),
    key: selectorKey(r),
  }));

  for (let i = 0; i < specs.length; i++) {
    const a = specs[i];
    if (!a) continue;
    for (let j = i + 1; j < specs.length; j++) {
      const b = specs[j];
      if (!b) continue;
      if (a.specificity !== b.specificity) continue;
      if (a.rule.then.action === b.rule.then.action) continue;
      if (a.key === b.key) {
        warnings.push({
          code: "ambiguous-overlap",
          ruleA: a.rule.id,
          ruleB: b.rule.id,
          specificity: a.specificity,
          message: `Rules "${a.rule.id}" (${a.rule.then.action}) and "${b.rule.id}" (${b.rule.then.action}) have identical selectors and specificity ${a.specificity}.`,
        });
      }
    }
  }
  return warnings;
}

/**
 * Compile declarative policy rules (validating regex safety and linting overlaps).
 */
export function compilePolicy(
  rules: readonly PolicyRule[],
  surfaceCatalog?: CompiledSurfaceCatalog,
): CompiledPolicy {
  const compiled: CompiledPolicyRule[] = rules.map((rule, idx) => {
    let textRegex: RegExp | undefined;
    if (rule.when.textRegex !== undefined) {
      const check = validateSafeRegex(rule.when.textRegex);
      if (!check.safe) {
        throw new RebadgeError({
          code: "E_UNSAFE_REGEX",
          message: `Unsafe textRegex in policy rule "${rule.id}": ${check.reason ?? "rejected"}`,
          remediation:
            "Simplify the regular expression without nested quantifiers or backreferences.",
        });
      }
      textRegex = new RegExp(rule.when.textRegex);
    }

    let lineRegex: RegExp | undefined;
    if (rule.when.lineRegex !== undefined) {
      const check = validateSafeRegex(rule.when.lineRegex);
      if (!check.safe) {
        throw new RebadgeError({
          code: "E_UNSAFE_REGEX",
          message: `Unsafe lineRegex in policy rule "${rule.id}": ${check.reason ?? "rejected"}`,
          remediation:
            "Simplify the regular expression without nested quantifiers or backreferences.",
        });
      }
      lineRegex = new RegExp(rule.when.lineRegex);
    }

    return {
      rule,
      specificity: computeRuleSpecificity(rule),
      orderIndex: idx,
      pathMatcher:
        rule.when.paths && rule.when.paths.length > 0
          ? compileGlobList(rule.when.paths)
          : undefined,
      textRegex,
      lineRegex,
    };
  });

  // Highest specificity first; later rule wins on exact tie (override layering)
  compiled.sort((a, b) => b.specificity - a.specificity || b.orderIndex - a.orderIndex);

  return {
    rules: compiled,
    warnings: lintPolicy(rules),
    surfaceCatalog,
  };
}

function ruleMatchesOccurrence(entry: CompiledPolicyRule, occ: Occurrence): boolean {
  const w = entry.rule.when;
  if (w.fileKinds && !w.fileKinds.includes(occ.context.fileKind)) return false;
  if (w.surfaces && !w.surfaces.includes(occ.surface)) return false;
  if (w.roles && !w.roles.includes(occ.context.role)) return false;
  if (w.nameRefs && !w.nameRefs.includes(occ.matched.nameRef)) return false;
  if (w.referenceLike !== undefined && w.referenceLike !== occ.context.isReferenceLike) {
    return false;
  }
  if (w.text !== undefined && occ.matched.text !== w.text) return false;
  if (entry.textRegex && !entry.textRegex.test(occ.matched.text)) return false;
  if (w.lineContains !== undefined && !occ.context.lineText.includes(w.lineContains)) return false;
  if (entry.lineRegex && !entry.lineRegex.test(occ.context.lineText)) return false;
  if (entry.pathMatcher && !entry.pathMatcher(occ.where.file)) return false;
  return true;
}

/**
 * Evaluate policy against an occurrence, returning the winning Decision and full trace.
 * Safety invariant: reference-like occurrences NEVER default to auto-rewrite.
 */
export function evaluatePolicy(occ: Occurrence, policy: CompiledPolicy): PolicyEvaluation {
  const trace: PolicyTraceEntry[] = [];
  let winner: CompiledPolicyRule | undefined;

  for (const entry of policy.rules) {
    const matched = ruleMatchesOccurrence(entry, occ);
    trace.push({
      ruleId: entry.rule.id,
      source: entry.rule.source,
      matched,
      specificity: entry.specificity,
      action: entry.rule.then.action,
    });
    if (matched && winner === undefined) {
      winner = entry;
    }
  }

  if (winner !== undefined) {
    return {
      decision: {
        action: winner.rule.then.action,
        source: winner.rule.source,
        ...(winner.rule.then.reason !== undefined ? { reason: winner.rule.then.reason } : {}),
      },
      winningRuleId: winner.rule.id,
      specificity: winner.specificity,
      trace,
    };
  }

  // Fallback 1: reference-like contexts never auto-rewrite
  if (occ.context.isReferenceLike) {
    return {
      decision: {
        action: "review",
        source: { kind: "default", ref: "reference-like-safety" },
        reason:
          "Reference-like context (URL, domain, or email) requires explicit decision before rewriting.",
      },
      winningRuleId: null,
      specificity: 0,
      trace,
    };
  }

  // Fallback 2: surface catalog default action
  const surfaceDef = policy.surfaceCatalog?.byId.get(occ.surface);
  if (surfaceDef) {
    return {
      decision: {
        action: surfaceDef.defaultAction,
        source: { kind: "preset", ref: `surface:${surfaceDef.id}` },
        reason: surfaceDef.description,
      },
      winningRuleId: null,
      specificity: 0,
      trace,
    };
  }

  // Fallback 3: generic rewrite default for non-reference identifiers/prose
  return {
    decision: {
      action: "rewrite",
      source: { kind: "default", ref: "default-rewrite" },
      reason: "Default rewrite for non-reference occurrence.",
    },
    winningRuleId: null,
    specificity: 0,
    trace,
  };
}
