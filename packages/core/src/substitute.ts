/**
 * Style-preserving substitution, exact overrides, self-overlap detection, and single-pass edits (P1.04).
 */
import { RebadgeError } from "./errors.js";
import { compileMatcher, matchText, type ExactOverride, type RawMatch } from "./matcher.js";
import { generateForms, type BrandSpec, type StyleId } from "./name.js";

export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  readonly occurrenceId?: string;
}

export interface BrandCollisionWarning {
  readonly code: "self-overlap" | "identical-form";
  readonly oldForm: string;
  readonly newForm: string;
  readonly message: string;
}

export interface CollisionReport {
  readonly selfOverlap: boolean;
  readonly warnings: readonly BrandCollisionWarning[];
}

export interface SubstitutionResult {
  readonly replacement: string;
  readonly style: StyleId;
  readonly viaOverride: boolean;
}

/**
 * Compute the style-preserving replacement string for a RawMatch.
 */
export function computeReplacement(
  match: RawMatch,
  to: BrandSpec,
  overrides: readonly ExactOverride[] = [],
  role?: string,
): SubstitutionResult {
  if (match.overrideTo !== undefined) {
    return {
      replacement: match.overrideTo,
      style: match.style,
      viaOverride: true,
    };
  }

  for (const ov of overrides) {
    if (ov.from === match.text) {
      return {
        replacement: ov.to,
        style: match.style,
        viaOverride: true,
      };
    }
  }

  if (match.extraKey !== undefined) {
    const targetExtra = to.extras[match.extraKey];
    if (targetExtra !== undefined && targetExtra.length > 0) {
      return {
        replacement: targetExtra,
        style: match.style,
        viaOverride: false,
      };
    }
  }

  const targetForms = generateForms(to.name);
  let effectiveStyle: StyleId = match.style;
  if (match.isSingleWord && role === "prose" && match.style === "pascal") {
    effectiveStyle = "display";
  }

  const direct = targetForms.get(effectiveStyle);
  if (direct !== undefined) {
    return {
      replacement: direct,
      style: effectiveStyle,
      viaOverride: false,
    };
  }

  return {
    replacement: to.name.display,
    style: "display",
    viaOverride: false,
  };
}

/**
 * Detect whether the new brand contains any old brand form (e.g., Nova -> NovaPro),
 * which would break naive multi-pass rewrites and affects idempotence warnings.
 */
export function detectBrandCollisions(
  from: BrandSpec,
  to: BrandSpec,
  overrides: readonly ExactOverride[] = [],
): CollisionReport {
  const matcher = compileMatcher(from, overrides);
  const toForms = generateForms(to.name);
  const warnings: BrandCollisionWarning[] = [];
  const seen = new Set<string>();

  const candidates: string[] = [...toForms.values(), ...Object.values(to.extras)];
  for (const newForm of candidates) {
    const hits = matchText(newForm, matcher);
    for (const hit of hits) {
      const key = `${hit.text}->${newForm}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (hit.text === newForm) {
        warnings.push({
          code: "identical-form",
          oldForm: hit.text,
          newForm,
          message: `Target form "${newForm}" is identical to source form "${hit.text}".`,
        });
      } else {
        warnings.push({
          code: "self-overlap",
          oldForm: hit.text,
          newForm,
          message: `Target form "${newForm}" contains source form "${hit.text}"; single-pass substitution is enforced.`,
        });
      }
    }
  }

  return {
    selfOverlap: warnings.length > 0,
    warnings,
  };
}

/**
 * Apply non-overlapping UTF-16 character range edits in a single deterministic pass.
 */
export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
  if (edits.length === 0) return text;

  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  const chunks: string[] = [];
  let cursor = 0;

  for (const edit of sorted) {
    if (edit.start < 0 || edit.end < edit.start || edit.end > text.length) {
      throw new RebadgeError({
        code: "E_INTERNAL",
        message: `Edit range [${edit.start}, ${edit.end}) is out of bounds for text length ${text.length}.`,
        remediation: "Re-generate the plan before applying.",
      });
    }
    if (edit.start < cursor) {
      throw new RebadgeError({
        code: "E_INTERNAL",
        message: `Overlapping edits detected at offset ${edit.start} (previous edit ended at ${cursor}).`,
        remediation: "Ensure edits are non-overlapping before applying.",
      });
    }
    chunks.push(text.slice(cursor, edit.start));
    chunks.push(edit.replacement);
    cursor = edit.end;
  }

  chunks.push(text.slice(cursor));
  return chunks.join("");
}
