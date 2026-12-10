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

const ACRONYM_VOWEL_SOUND_LETTERS = new Set([
  "A",
  "E",
  "F",
  "H",
  "I",
  "L",
  "M",
  "N",
  "O",
  "R",
  "S",
  "X",
]);

const SILENT_H_PREFIX_RE = /^(?:hour|honest|honor|honour|heir)/;
const CONSONANT_SOUND_VOWEL_PREFIX_RE =
  /^(?:one|once)$|^(?:uni(?:corn|form|fy|lateral|on|que|son|t|ted|ty|vers)|use(?:r|ful|less|d|s)?$|usab|usag|usual|util|utop|euro|euph|eul|ukulele|uranium|uv)/;
const ARTICLE_ROLES = new Set(["prose", "comment", "string-literal"]);
const ARTICLE_BOUNDARY_BEFORE_RE = /^[\s([{"'`>—–,:;!?]$/;

/**
 * Determine the English indefinite article ("a" or "an") for a phrase based on the spoken
 * phonetic onset of its leading word, or `null` if the phrase does not start with a letter.
 */
export function indefiniteArticleFor(phrase: string): "a" | "an" | null {
  const m = /^([A-Za-z]+)/.exec(phrase);
  if (!m?.[1]) return null;
  const word = m[1];

  // All-uppercase initialisms / acronyms (e.g., HTML, MCP, SQL, URL, UI, UUID)
  const isAllUpper = word.length >= 2 && word === word.toUpperCase() && word !== word.toLowerCase();
  if (isAllUpper) {
    if (word === "UI" || word === "UUID") return "a";
    if (!/[AEIOUY]/.test(word.slice(1))) {
      return ACRONYM_VOWEL_SOUND_LETTERS.has(word[0] ?? "") ? "an" : "a";
    }
  }

  const lower = word.toLowerCase();
  if (SILENT_H_PREFIX_RE.test(lower)) return "an";
  if (CONSONANT_SOUND_VOWEL_PREFIX_RE.test(lower)) return "a";
  return /^[aeiou]/.test(lower) ? "an" : "a";
}

/**
 * Expand a brand-replacement TextEdit backward to adjust a preceding English indefinite article
 * (`a` <-> `an`) when the replacement changes the spoken phonetic onset in prose, comments, or
 * string literals.
 *
 * Only modifies the article when the existing article matches the source brand's phonetic onset,
 * preserving idempotence (I1), exact round-trip reversibility (I2), and non-overlap (`minStart`).
 */
export function adjustEnglishArticleEdit(
  text: string,
  edit: TextEdit,
  matchedText: string,
  role: string,
  minStart = 0,
): TextEdit {
  if (!ARTICLE_ROLES.has(role)) return edit;
  if (edit.replacement === matchedText) return edit;

  const fromArticle = indefiniteArticleFor(matchedText);
  const toArticle = indefiniteArticleFor(edit.replacement);
  if (!fromArticle || !toArticle || fromArticle === toArticle) return edit;

  let cursor = edit.start;
  // Allow a single inline markdown wrapper immediately before the brand (e.g. a `Brand`)
  if (
    (role === "prose" || role === "comment") &&
    cursor > minStart &&
    (text[cursor - 1] === "`" || text[cursor - 1] === "*" || text[cursor - 1] === "_")
  ) {
    cursor -= 1;
  }

  // Require horizontal whitespace (same line) between article and brand
  const wsEnd = cursor;
  while (cursor > minStart && (text[cursor - 1] === " " || text[cursor - 1] === "\t")) {
    cursor -= 1;
  }
  const wsStart = cursor;
  if (wsStart === wsEnd) return edit;

  // Extract preceding alphabetic word
  let wordStart = wsStart;
  while (wordStart > minStart && /[A-Za-z]/.test(text[wordStart - 1] ?? "")) {
    wordStart -= 1;
  }
  if (wordStart === wsStart) return edit;

  // Ensure word boundary before article (never touch hyphenated/path/identifier compounds)
  if (wordStart > 0) {
    const beforeChar = text[wordStart - 1] ?? "";
    if (!ARTICLE_BOUNDARY_BEFORE_RE.test(beforeChar)) return edit;
  }

  const rawArticle = text.slice(wordStart, wsStart);
  if (rawArticle.toLowerCase() !== fromArticle) return edit;

  let nextArticle: string;
  if (rawArticle === rawArticle.toLowerCase()) {
    nextArticle = toArticle;
  } else if (rawArticle === "AN") {
    nextArticle = "A";
  } else if (rawArticle === "An") {
    nextArticle = "A";
  } else if (rawArticle === "A") {
    const replIsAllCaps =
      edit.replacement.length > 1 &&
      edit.replacement === edit.replacement.toUpperCase() &&
      edit.replacement !== edit.replacement.toLowerCase();
    nextArticle = replIsAllCaps ? "AN" : "An";
  } else {
    nextArticle = toArticle === "an" ? "An" : "A";
  }

  return {
    ...edit,
    start: wordStart,
    replacement: `${nextArticle}${text.slice(wsStart, edit.start)}${edit.replacement}`,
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
