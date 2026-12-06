/**
 * Possible Match Discovery — Track 2 near-miss scanner (ADR-0003).
 *
 * Scans text for non-canonical brand variants (e.g. `acme__cloud`, `ACME:cloud`, `acme_Cloud`)
 * and unaligned substrings (e.g. `myacmecloudapp`) that are NOT already matched by the exact
 * Aho-Corasick DFA matcher, and infers casing- and separator-preserving replacement suggestions
 * that users can inspect and opt into via `rebadge.jsonc` `overrides`.
 */
import type { RawMatch } from "./matcher.js";
import { generateForms, type BrandSpec, type Name } from "./name.js";
import {
  isDigitChar,
  isLetterChar,
  isLowerChar,
  isUpperChar,
  isWordChar,
  toTitleWord,
  toUpperStable,
} from "./tokenizer.js";

export type PossibleMatchKind = "non-canonical-style" | "unaligned-substring";

export interface PossibleMatch {
  readonly charStart: number;
  readonly charEnd: number;
  readonly line: number;
  readonly column: number;
  readonly text: string;
  readonly suggestedTo: string;
  readonly kind: PossibleMatchKind;
  readonly matchedFragment: string;
  readonly nameRef: string;
  readonly lineSnippet: string;
}

export interface PossibleMatchSample {
  readonly file: string;
  readonly line: number;
  readonly snippet: string;
}

export interface PossibleMatchGroup {
  readonly text: string;
  readonly suggestedTo: string;
  readonly kind: PossibleMatchKind;
  readonly count: number;
  readonly files: readonly string[];
  readonly samples: readonly PossibleMatchSample[];
}

interface Span {
  readonly start: number;
  readonly end: number;
}

type WordCase = "upper" | "title" | "lower";

const MIN_UNALIGNED_LEN = 5;
const MAX_ENCLOSING_TOKEN_LEN = 80;
const MAX_SEPARATOR_LEN = 3;

function isSeparatorCode(code: number): boolean {
  // '-', '_', '.', ':', '/', ' ', '\t'
  return (
    code === 45 ||
    code === 95 ||
    code === 46 ||
    code === 58 ||
    code === 47 ||
    code === 32 ||
    code === 9
  );
}

function foldCaseIndexPreserving(text: string): string {
  const lowered = text.toLowerCase();
  if (lowered.length === text.length) return lowered;
  // Rare Unicode case-folding length expansion (e.g. U+0130): fall back to ASCII-only folding
  // so UTF-16 offsets stay 1-to-1 with `text`.
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : text[i];
  }
  return out;
}

function classifyWordCase(word: string): WordCase {
  let hasUpper = false;
  let hasLower = false;
  for (const ch of word) {
    if (isUpperChar(ch)) hasUpper = true;
    else if (isLowerChar(ch)) hasLower = true;
  }
  if (hasUpper && !hasLower) return "upper";
  if (!hasUpper && hasLower) return "lower";
  const first = word[0] ?? "";
  if (isUpperChar(first)) return "title";
  return "lower";
}

function applyWordCase(word: string, casing: WordCase): string {
  if (casing === "upper") return toUpperStable(word);
  if (casing === "title") return toTitleWord(word);
  return word;
}

function inferSequenceReplacement(
  rawWords: readonly string[],
  separators: readonly string[],
  to: BrandSpec,
): string {
  const toWords = to.name.words;
  const cases = rawWords.map(classifyWordCase);

  if (toWords.length === 1) {
    const single = toWords[0] ?? to.name.joined;
    const allUpper = cases.every((c) => c === "upper");
    const allLower = cases.every((c) => c === "lower");
    if (allUpper) return toUpperStable(single);
    if (allLower) return single;
    return toTitleWord(single);
  }

  if (toWords.length === rawWords.length) {
    let result = "";
    for (let i = 0; i < toWords.length; i++) {
      const w = toWords[i] ?? "";
      const c = cases[i] ?? "lower";
      result += applyWordCase(w, c);
      if (i < separators.length) {
        result += separators[i] ?? "";
      }
    }
    return result;
  }

  // Different word counts: preserve primary separator and apply leading/trailing word casing.
  const primarySep = separators[0] ?? "-";
  const firstCase = cases[0] ?? "lower";
  const restCase = cases[cases.length - 1] ?? firstCase;
  return toWords
    .map((w, idx) => applyWordCase(w, idx === 0 ? firstCase : restCase))
    .join(primarySep);
}

function inferFragmentReplacement(fragment: string, to: BrandSpec): string {
  const casing = classifyWordCase(fragment);
  if (casing === "upper") return toUpperStable(to.name.joined);
  if (casing === "title")
    return generateForms(to.name).get("pascal") ?? toTitleWord(to.name.joined);
  return to.name.joined;
}

function isOuterLeftAligned(text: string, start: number): boolean {
  if (start <= 0) return true;
  const prev = text[start - 1] ?? "";
  const first = text[start] ?? "";
  if (!isWordChar(prev)) return true;
  if (isLowerChar(prev) && isUpperChar(first)) return true;
  if ((isDigitChar(prev) && isLetterChar(first)) || (isLetterChar(prev) && isDigitChar(first))) {
    return true;
  }
  return false;
}

function isOuterRightAligned(text: string, end: number): boolean {
  if (end >= text.length) return true;
  const last = text[end - 1] ?? "";
  const next = text[end] ?? "";
  if (!isWordChar(next)) return true;
  if (isLowerChar(last) && isUpperChar(next)) return true;
  if ((isDigitChar(last) && isLetterChar(next)) || (isLetterChar(last) && isDigitChar(next))) {
    return true;
  }
  return false;
}

function overlapsAny(start: number, end: number, spans: readonly Span[]): boolean {
  // Spans are kept sorted by start; binary search for the last span starting < end.
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const s = spans[mid];
    if (!s) break;
    if (s.end <= start) {
      lo = mid + 1;
    } else if (s.start >= end) {
      hi = mid - 1;
    } else {
      return true;
    }
  }
  return false;
}

function getLineColAndSnippet(
  text: string,
  start: number,
  end: number,
): { readonly line: number; readonly column: number; readonly snippet: string } {
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < start; i++) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNl = i;
    }
  }
  const lineStart = lastNl + 1;
  let lineEnd = end;
  while (
    lineEnd < text.length &&
    text.charCodeAt(lineEnd) !== 10 &&
    text.charCodeAt(lineEnd) !== 13
  ) {
    lineEnd += 1;
  }
  const rawLine = text.slice(lineStart, lineEnd);
  const snippet = rawLine.length <= 200 ? rawLine : `${rawLine.slice(0, 197)}...`;
  return { line, column: start - lastNl, snippet };
}

/**
 * Discover non-canonical style variants and unaligned substring near-misses in `text`
 * that are not already covered by exact `matchText` hits.
 */
export function discoverPossibleMatches(
  text: string,
  from: BrandSpec,
  to: BrandSpec,
  existingMatches: readonly RawMatch[] = [],
): readonly PossibleMatch[] {
  if (text.length === 0) return [];

  const allNames: { readonly ref: string; readonly name: Name }[] = [
    { ref: "primary", name: from.name },
    ...from.aliases.map((alias, idx) => ({
      ref: `alias:${idx}:${alias.joined}`,
      name: alias,
    })),
  ];

  const lower = foldCaseIndexPreserving(text);

  // Quick bailout: if no brand's first word or joined form appears anywhere in `lower`, skip file.
  let anySignal = false;
  for (const item of allNames) {
    const firstWord = item.name.words[0];
    if (firstWord && firstWord.length > 0 && lower.includes(firstWord)) {
      anySignal = true;
      break;
    }
    if (item.name.joined.length >= MIN_UNALIGNED_LEN && lower.includes(item.name.joined)) {
      anySignal = true;
      break;
    }
  }
  if (!anySignal) return [];

  const exactSpans: Span[] = existingMatches
    .map((m) => ({ start: m.charStart, end: m.charEnd }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const found: PossibleMatch[] = [];
  const foundSpans: Span[] = [];

  const insertSpan = (start: number, end: number): void => {
    let idx = foundSpans.length;
    while (idx > 0 && (foundSpans[idx - 1]?.start ?? 0) > start) {
      idx -= 1;
    }
    foundSpans.splice(idx, 0, { start, end });
  };

  // Pass 1: Multi-word non-canonical style sequences (e.g. `acme__Cloud`, `ACME:cloud`, `ACME - Cloud`)
  for (const item of allNames) {
    const words = item.name.words;
    if (words.length < 2) continue;
    const firstWord = words[0];
    if (!firstWord || firstWord.length === 0) continue;

    let searchFrom = 0;
    while (searchFrom < lower.length) {
      const hitStart = lower.indexOf(firstWord, searchFrom);
      if (hitStart === -1) break;
      searchFrom = hitStart + 1;

      if (!isOuterLeftAligned(text, hitStart)) continue;

      let cursor = hitStart + firstWord.length;
      const rawWords: string[] = [text.slice(hitStart, cursor)];
      const separators: string[] = [];
      let matchedAll = true;

      for (let wIdx = 1; wIdx < words.length; wIdx++) {
        const nextWord = words[wIdx];
        if (!nextWord) {
          matchedAll = false;
          break;
        }
        const sepStart = cursor;
        while (
          cursor < text.length &&
          cursor - sepStart < MAX_SEPARATOR_LEN &&
          isSeparatorCode(text.charCodeAt(cursor))
        ) {
          cursor += 1;
        }
        const sep = text.slice(sepStart, cursor);
        if (!lower.startsWith(nextWord, cursor)) {
          matchedAll = false;
          break;
        }
        separators.push(sep);
        rawWords.push(text.slice(cursor, cursor + nextWord.length));
        cursor += nextWord.length;
      }

      if (!matchedAll) continue;
      const hitEnd = cursor;
      if (!isOuterRightAligned(text, hitEnd)) continue;
      if (overlapsAny(hitStart, hitEnd, exactSpans) || overlapsAny(hitStart, hitEnd, foundSpans)) {
        continue;
      }

      const rawText = text.slice(hitStart, hitEnd);
      const suggestedTo = inferSequenceReplacement(rawWords, separators, to);
      if (suggestedTo.length === 0 || suggestedTo === rawText) continue;

      const loc = getLineColAndSnippet(text, hitStart, hitEnd);
      found.push({
        charStart: hitStart,
        charEnd: hitEnd,
        line: loc.line,
        column: loc.column,
        text: rawText,
        suggestedTo,
        kind: "non-canonical-style",
        matchedFragment: rawText,
        nameRef: item.ref,
        lineSnippet: loc.snippet,
      });
      insertSpan(hitStart, hitEnd);
      searchFrom = hitEnd;
    }
  }

  // Pass 2: Joined-form non-canonical casing (e.g. `AcMeClOuD`) & unaligned substrings (e.g. `myacmecloudapp`)
  for (const item of allNames) {
    const joined = item.name.joined;
    if (joined.length < MIN_UNALIGNED_LEN) continue;

    let searchFrom = 0;
    while (searchFrom < lower.length) {
      const hitStart = lower.indexOf(joined, searchFrom);
      if (hitStart === -1) break;
      const hitEnd = hitStart + joined.length;
      searchFrom = hitEnd;

      if (overlapsAny(hitStart, hitEnd, exactSpans) || overlapsAny(hitStart, hitEnd, foundSpans)) {
        continue;
      }

      // Expand to the enclosing alphanumeric word token so accepted overrides are word-aligned
      // and work cleanly with `rebadge plan && rebadge apply`.
      let tokStart = hitStart;
      while (tokStart > 0 && isWordChar(text[tokStart - 1] ?? "")) {
        tokStart -= 1;
      }
      let tokEnd = hitEnd;
      while (tokEnd < text.length && isWordChar(text[tokEnd] ?? "")) {
        tokEnd += 1;
      }

      if (tokEnd - tokStart > MAX_ENCLOSING_TOKEN_LEN) continue;
      if (overlapsAny(tokStart, tokEnd, exactSpans) || overlapsAny(tokStart, tokEnd, foundSpans)) {
        continue;
      }

      const rawToken = text.slice(tokStart, tokEnd);
      const fragment = text.slice(hitStart, hitEnd);
      const replacementFragment = inferFragmentReplacement(fragment, to);
      const suggestedTo =
        text.slice(tokStart, hitStart) + replacementFragment + text.slice(hitEnd, tokEnd);
      if (suggestedTo.length === 0 || suggestedTo === rawToken) continue;

      const kind: PossibleMatchKind =
        tokStart === hitStart && tokEnd === hitEnd ? "non-canonical-style" : "unaligned-substring";
      const loc = getLineColAndSnippet(text, tokStart, tokEnd);
      found.push({
        charStart: tokStart,
        charEnd: tokEnd,
        line: loc.line,
        column: loc.column,
        text: rawToken,
        suggestedTo,
        kind,
        matchedFragment: fragment,
        nameRef: item.ref,
        lineSnippet: loc.snippet,
      });
      insertSpan(tokStart, tokEnd);
      searchFrom = tokEnd;
    }
  }

  return found.sort((a, b) => a.charStart - b.charStart || a.charEnd - b.charEnd);
}

/**
 * Deduplicate and aggregate per-file possible matches into sorted reviewable groups.
 */
export function aggregatePossibleMatches(
  perFile: readonly { readonly file: string; readonly matches: readonly PossibleMatch[] }[],
  maxSamplesPerGroup = 3,
): readonly PossibleMatchGroup[] {
  const byKey = new Map<
    string,
    {
      text: string;
      suggestedTo: string;
      kind: PossibleMatchKind;
      count: number;
      files: Set<string>;
      samples: PossibleMatchSample[];
    }
  >();

  for (const entry of perFile) {
    for (const m of entry.matches) {
      const key = `${m.text}\0${m.suggestedTo}`;
      let group = byKey.get(key);
      if (!group) {
        group = {
          text: m.text,
          suggestedTo: m.suggestedTo,
          kind: m.kind,
          count: 0,
          files: new Set(),
          samples: [],
        };
        byKey.set(key, group);
      }
      group.count += 1;
      group.files.add(entry.file);
      if (group.samples.length < maxSamplesPerGroup) {
        group.samples.push({
          file: entry.file,
          line: m.line,
          snippet: m.lineSnippet,
        });
      }
    }
  }

  return [...byKey.values()]
    .map((g) => ({
      text: g.text,
      suggestedTo: g.suggestedTo,
      kind: g.kind,
      count: g.count,
      files: [...g.files].sort(),
      samples: g.samples,
    }))
    .sort((a, b) => {
      // Non-canonical style hits first (higher signal), then by count desc, then lexicographically
      if (a.kind !== b.kind) {
        return a.kind === "non-canonical-style" ? -1 : 1;
      }
      return b.count - a.count || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0);
    });
}
