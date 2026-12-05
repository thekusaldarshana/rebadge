/**
 * Leftmost-longest, word-aligned brand matcher (P1.03, ADR-0003).
 * Compiles all old-brand forms, aliases, extras, and exact overrides into a single
 * deterministic Trie with first-code-unit fast dispatch. Pattern input order never affects results.
 */
import { generateBrandForms, type BrandFormEntry, type BrandSpec, type StyleId } from "./name.js";
import { isDigitChar, isLetterChar, isLowerChar, isUpperChar, isWordChar } from "./tokenizer.js";

export interface ExactOverride {
  readonly from: string;
  readonly to: string;
  readonly reason?: string;
}

export interface CompiledPattern {
  readonly text: string;
  readonly style: StyleId;
  readonly nameRef: string;
  readonly extraKey?: string;
  readonly overrideTo?: string;
  readonly isSingleWord: boolean;
  readonly priority: number;
  readonly firstChar: string;
  readonly lastChar: string;
  readonly startsWithWordChar: boolean;
  readonly endsWithWordChar: boolean;
  readonly isAllUpperLetters: boolean;
  readonly isAllLowerLetters: boolean;
}

interface TrieNode {
  children: Map<number, TrieNode>;
  pattern: CompiledPattern | undefined;
}

export interface CompiledMatcher {
  readonly brand: BrandSpec;
  readonly patterns: readonly CompiledPattern[];
  readonly root: TrieNode;
  readonly firstCodeUnits: Uint8Array;
  readonly firstNonAscii: ReadonlySet<number>;
  readonly maxPatternLen: number;
}

export interface RawMatch {
  readonly charStart: number;
  readonly charEnd: number;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly line: number;
  readonly column: number;
  readonly text: string;
  readonly style: StyleId;
  readonly nameRef: string;
  readonly isSingleWord?: boolean;
  readonly extraKey?: string;
  readonly overrideTo?: string;
}

function getFirstCodePoint(s: string): string {
  const cp = s.codePointAt(0);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

function getLastCodePoint(s: string): string {
  if (s.length === 0) return "";
  const lastCode = s.charCodeAt(s.length - 1);
  if (lastCode >= 0xdc00 && lastCode <= 0xdfff && s.length >= 2) {
    const prevCode = s.charCodeAt(s.length - 2);
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
      return s.slice(s.length - 2);
    }
  }
  return s.slice(s.length - 1);
}

function getCodePointBefore(text: string, idx: number): string {
  if (idx <= 0) return "";
  const prev = text.charCodeAt(idx - 1);
  if (prev >= 0xdc00 && prev <= 0xdfff && idx >= 2) {
    const hi = text.charCodeAt(idx - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) {
      return text.slice(idx - 2, idx);
    }
  }
  return text.slice(idx - 1, idx);
}

function getCodePointAt(text: string, idx: number): string {
  if (idx >= text.length) return "";
  const cp = text.codePointAt(idx);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

function toCompiledPattern(entry: BrandFormEntry, overrideTo?: string): CompiledPattern {
  const chars = [...entry.text];
  const letters = chars.filter((c) => isLetterChar(c));
  const firstChar = getFirstCodePoint(entry.text);
  const lastChar = getLastCodePoint(entry.text);

  return {
    text: entry.text,
    style: entry.style,
    nameRef: entry.nameRef,
    ...(entry.extraKey !== undefined ? { extraKey: entry.extraKey } : {}),
    ...(overrideTo !== undefined ? { overrideTo } : {}),
    isSingleWord: entry.isSingleWord,
    priority: entry.priority,
    firstChar,
    lastChar,
    startsWithWordChar: isWordChar(firstChar),
    endsWithWordChar: isWordChar(lastChar),
    isAllUpperLetters: letters.length > 0 && letters.every((c) => isUpperChar(c)),
    isAllLowerLetters: letters.length > 0 && letters.every((c) => isLowerChar(c)),
  };
}

/**
 * Compile brand forms + exact overrides into a single deterministic Trie matcher.
 */
export function compileMatcher(
  brand: BrandSpec,
  overrides: readonly ExactOverride[] = [],
): CompiledMatcher {
  const byText = new Map<string, CompiledPattern>();

  for (const form of generateBrandForms(brand)) {
    byText.set(form.text, toCompiledPattern(form));
  }

  for (const ov of overrides) {
    if (ov.from.length === 0) continue;
    const existing = byText.get(ov.from);
    const base: BrandFormEntry = {
      text: ov.from,
      style: existing?.style ?? "extra",
      nameRef: existing?.nameRef ?? "override",
      isSingleWord: false,
      priority: 2000,
    };
    byText.set(ov.from, toCompiledPattern(base, ov.to));
  }

  const patterns = [...byText.values()].sort((a, b) =>
    a.text < b.text ? -1 : a.text > b.text ? 1 : b.priority - a.priority,
  );

  const root: TrieNode = { children: new Map(), pattern: undefined };
  const firstCodeUnits = new Uint8Array(128);
  const firstNonAscii = new Set<number>();
  let maxPatternLen = 0;

  for (const pat of patterns) {
    if (pat.text.length === 0) continue;
    if (pat.text.length > maxPatternLen) maxPatternLen = pat.text.length;
    const firstUnit = pat.text.charCodeAt(0);
    if (firstUnit < 128) {
      firstCodeUnits[firstUnit] = 1;
    } else {
      firstNonAscii.add(firstUnit);
    }

    let node = root;
    for (let i = 0; i < pat.text.length; i++) {
      const unit = pat.text.charCodeAt(i);
      let next = node.children.get(unit);
      if (!next) {
        next = { children: new Map(), pattern: undefined };
        node.children.set(unit, next);
      }
      node = next;
    }
    if (!node.pattern || pat.priority > node.pattern.priority) {
      node.pattern = pat;
    }
  }

  return {
    brand,
    patterns,
    root,
    firstCodeUnits,
    firstNonAscii,
    maxPatternLen,
  };
}

/**
 * Check whether a candidate match `[start, end)` is word-aligned for its style.
 * Guarantees no mid-word corruption (e.g. `mask` never matches inside `masked`).
 */
export function isWordAligned(
  text: string,
  start: number,
  end: number,
  pat: CompiledPattern,
): boolean {
  const prevChar = getCodePointBefore(text, start);
  const nextChar = getCodePointAt(text, end);

  // Left boundary check
  if (prevChar.length > 0) {
    if (pat.style === "scope") {
      // `@scope` must not be preceded by a word char (e.g., user@scope.com is an email, not an npm scope)
      if (isWordChar(prevChar)) return false;
    } else if (pat.startsWithWordChar && isWordChar(prevChar)) {
      const caseBoundary = isLowerChar(prevChar) && isUpperChar(pat.firstChar);
      const digitBoundary =
        (isDigitChar(prevChar) && isLetterChar(pat.firstChar)) ||
        (isLetterChar(prevChar) && isDigitChar(pat.firstChar));
      if (!caseBoundary && !digitBoundary) {
        return false;
      }
    }
  }

  // Right boundary check
  if (nextChar.length > 0) {
    if (pat.endsWithWordChar && isWordChar(nextChar)) {
      if (pat.isAllUpperLetters) {
        // ALL_CAPS followed by uppercase letter (e.g. MASKED) is mid-word;
        // allow digit boundary (e.g. NOVA2) or acronym->TitleCase? No, ALL_CAPS+lower like AKERUa is mid-word.
        const digitBoundary = isLetterChar(pat.lastChar) && isDigitChar(nextChar);
        if (!digitBoundary) return false;
      } else {
        // lower -> Upper (e.g. akeruFeedbackUi, AkeruMemoryRevision) is a valid camel/Pascal word boundary
        const caseBoundary = isLowerChar(pat.lastChar) && isUpperChar(nextChar);
        const digitBoundary =
          (isLetterChar(pat.lastChar) && isDigitChar(nextChar)) ||
          (isDigitChar(pat.lastChar) && isLetterChar(nextChar));
        if (!caseBoundary && !digitBoundary) {
          return false;
        }
      }
    }
  }

  return true;
}

function charUtf8Bytes(text: string, index: number): { bytes: number; step: number } {
  const cp = text.charCodeAt(index);
  if (cp >= 0xd800 && cp <= 0xdbff && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1);
    if (next >= 0xdc00 && next <= 0xdfff) {
      return { bytes: 4, step: 2 };
    }
  }
  if (cp < 0x80) return { bytes: 1, step: 1 };
  if (cp < 0x800) return { bytes: 2, step: 1 };
  return { bytes: 3, step: 1 };
}

function inferSingleWordStyle(
  text: string,
  start: number,
  end: number,
  pat: CompiledPattern,
): StyleId {
  if (!pat.isSingleWord || pat.overrideTo !== undefined || pat.style === "scope") {
    return pat.style;
  }
  const prev = getCodePointBefore(text, start);
  const next = getCodePointAt(text, end);

  if (pat.isAllUpperLetters) {
    if (prev === "-" || next === "-") return "screaming-kebab";
    if (prev === "_" || next === "_") return "joined-upper";
    return "joined-upper";
  }

  if (pat.isAllLowerLetters) {
    if (prev === "-" || next === "-") return "kebab";
    if (prev === "_" || next === "_") return "snake";
    if (prev === "." || next === ".") return "joined-lower";
    if (prev === "/" || next === "/") return "kebab";
    if (isUpperChar(next)) return "camel";
    return "camel";
  }

  // TitleCase single word (e.g. "Nova")
  if (isUpperChar(pat.firstChar)) {
    if (isWordChar(prev) || isWordChar(next)) return "pascal";
    return "pascal";
  }

  return pat.style;
}

/**
 * Scan text using leftmost-longest word-aligned matching.
 * Single linear pass tracking byte offsets and 1-based line/column numbers.
 */
export function matchText(text: string, matcher: CompiledMatcher): RawMatch[] {
  const results: RawMatch[] = [];
  if (text.length === 0 || matcher.maxPatternLen === 0) return results;

  const { root, firstCodeUnits, firstNonAscii } = matcher;
  const len = text.length;

  let i = 0;
  let byteOffset = 0;
  let line = 1;
  let column = 1;

  const advanceTo = (target: number): void => {
    while (i < target) {
      const code = text.charCodeAt(i);
      if (code === 10) {
        line += 1;
        column = 1;
        byteOffset += 1;
        i += 1;
      } else if (code < 128) {
        column += 1;
        byteOffset += 1;
        i += 1;
      } else {
        const { bytes, step } = charUtf8Bytes(text, i);
        column += 1;
        byteOffset += bytes;
        i += step;
      }
    }
  };

  while (i < len) {
    const firstUnit = text.charCodeAt(i);
    const couldStart =
      firstUnit < 128 ? firstCodeUnits[firstUnit] === 1 : firstNonAscii.has(firstUnit);

    if (couldStart) {
      let node: TrieNode | undefined = root;
      let bestPat: CompiledPattern | undefined;
      let bestEnd = i;

      for (let j = i; j < len; j++) {
        node = node.children.get(text.charCodeAt(j));
        if (!node) break;
        if (node.pattern !== undefined) {
          const candEnd = j + 1;
          if (isWordAligned(text, i, candEnd, node.pattern)) {
            if (
              bestPat === undefined ||
              candEnd > bestEnd ||
              (candEnd === bestEnd && node.pattern.priority > bestPat.priority)
            ) {
              bestPat = node.pattern;
              bestEnd = candEnd;
            }
          }
        }
      }

      if (bestPat !== undefined) {
        const matchStart = i;
        const matchByteStart = byteOffset;
        const matchLine = line;
        const matchColumn = column;
        const resolvedStyle = inferSingleWordStyle(text, matchStart, bestEnd, bestPat);

        advanceTo(bestEnd);

        results.push({
          charStart: matchStart,
          charEnd: bestEnd,
          byteStart: matchByteStart,
          byteEnd: byteOffset,
          line: matchLine,
          column: matchColumn,
          text: bestPat.text,
          style: resolvedStyle,
          nameRef: bestPat.nameRef,
          isSingleWord: bestPat.isSingleWord,
          ...(bestPat.extraKey !== undefined ? { extraKey: bestPat.extraKey } : {}),
          ...(bestPat.overrideTo !== undefined ? { overrideTo: bestPat.overrideTo } : {}),
        });
        continue;
      }
    }

    if (firstUnit === 10) {
      line += 1;
      column = 1;
      byteOffset += 1;
      i += 1;
    } else if (firstUnit < 128) {
      column += 1;
      byteOffset += 1;
      i += 1;
    } else {
      const { bytes, step } = charUtf8Bytes(text, i);
      column += 1;
      byteOffset += bytes;
      i += step;
    }
  }

  return results;
}
