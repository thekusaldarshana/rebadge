/**
 * Unicode-aware, locale-independent identifier tokenizer (P1.01).
 * Splits identifiers into words while recording exact separators and per-word casing
 * so `joinIdentifier(splitIdentifier(x)) === x` holds for every string.
 */

export type WordCase = "lower" | "upper" | "title" | "mixed" | "digits";

export interface IdentifierWord {
  readonly raw: string;
  readonly lower: string;
  readonly casing: WordCase;
  readonly start: number;
  readonly end: number;
}

export interface TokenizedIdentifier {
  readonly original: string;
  readonly leading: string;
  readonly words: readonly IdentifierWord[];
  readonly separators: readonly string[];
  readonly trailing: string;
}

const UPPER_RE = /\p{Lu}/u;
const LOWER_RE = /\p{Ll}/u;
const LETTER_RE = /\p{L}/u;
const DIGIT_RE = /\p{Nd}/u;
const WORD_CHAR_RE = /[\p{L}\p{Nd}]/u;

export function isUpperChar(ch: string): boolean {
  if (ch.length === 0) return false;
  const c = ch.charCodeAt(0);
  if (c < 128) return c >= 65 && c <= 90;
  return UPPER_RE.test(ch);
}

export function isLowerChar(ch: string): boolean {
  if (ch.length === 0) return false;
  const c = ch.charCodeAt(0);
  if (c < 128) return c >= 97 && c <= 122;
  return LOWER_RE.test(ch);
}

export function isLetterChar(ch: string): boolean {
  if (ch.length === 0) return false;
  const c = ch.charCodeAt(0);
  if (c < 128) return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  return LETTER_RE.test(ch);
}

export function isDigitChar(ch: string): boolean {
  if (ch.length === 0) return false;
  const c = ch.charCodeAt(0);
  if (c < 128) return c >= 48 && c <= 57;
  return DIGIT_RE.test(ch);
}

export function isWordChar(ch: string): boolean {
  if (ch.length === 0) return false;
  const c = ch.charCodeAt(0);
  if (c < 128) {
    return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  }
  return WORD_CHAR_RE.test(ch);
}

/**
 * Locale-independent lowercase helper (avoids Turkish dotted-I surprises).
 */
export function toLowerStable(input: string): string {
  return input.normalize("NFC").toLowerCase();
}

/**
 * Locale-independent uppercase helper.
 */
export function toUpperStable(input: string): string {
  return input.normalize("NFC").toUpperCase();
}

/**
 * Capitalize the first Unicode code point of a lowercase word.
 */
export function toTitleWord(word: string): string {
  const chars = [...word.normalize("NFC")];
  const first = chars[0];
  if (first === undefined) return "";
  return first.toUpperCase() + chars.slice(1).join("").toLowerCase();
}

function classifyWordCase(raw: string): WordCase {
  const chars = [...raw];
  if (chars.length === 0) return "lower";
  if (chars.every((c) => isDigitChar(c))) return "digits";

  const letters = chars.filter((c) => isLetterChar(c));
  if (letters.length === 0) return "lower";

  if (letters.every((c) => isLowerChar(c))) return "lower";
  if (letters.every((c) => isUpperChar(c))) return "upper";

  const first = letters[0];
  if (first !== undefined && isUpperChar(first) && letters.slice(1).every((c) => isLowerChar(c))) {
    return "title";
  }
  return "mixed";
}

/**
 * Split an arbitrary string into words + exact separator metadata.
 * Round-trip guarantee: `joinIdentifier(splitIdentifier(s)) === s`.
 */
export function splitIdentifier(input: string): TokenizedIdentifier {
  // Collect code points with their UTF-16 start/end indices
  const units: { ch: string; start: number; end: number }[] = [];
  for (let i = 0; i < input.length;) {
    const cp = input.codePointAt(i);
    if (cp === undefined) break;
    const ch = String.fromCodePoint(cp);
    units.push({ ch, start: i, end: i + ch.length });
    i += ch.length;
  }

  const words: IdentifierWord[] = [];
  const separators: string[] = [];
  let leading = "";
  let trailing = "";

  let idx = 0;
  // Consume leading non-word chars
  while (idx < units.length && !isWordChar(units[idx]?.ch ?? "")) {
    leading += units[idx]?.ch ?? "";
    idx += 1;
  }

  while (idx < units.length) {
    // Read one word run starting at idx (guaranteed word char)
    const wordStart = units[idx]?.start ?? 0;
    let raw = units[idx]?.ch ?? "";
    let wordEnd = units[idx]?.end ?? wordStart;
    idx += 1;

    while (idx < units.length) {
      const prev = units[idx - 1]?.ch ?? "";
      const curr = units[idx]?.ch ?? "";
      const next = units[idx + 1]?.ch ?? "";

      if (!isWordChar(curr)) break;

      // Case boundary: lower -> Upper (e.g. acmeCloud -> acme | Cloud)
      if (isLowerChar(prev) && isUpperChar(curr)) break;

      // Acronym boundary: Upper -> Upper + Lower (e.g. HTTPServer -> HTTP | Server)
      if (isUpperChar(prev) && isUpperChar(curr) && isLowerChar(next)) break;

      // Letter <-> Digit boundary (e.g. v2Beta -> v | 2 | Beta)
      if ((isLetterChar(prev) && isDigitChar(curr)) || (isDigitChar(prev) && isLetterChar(curr))) {
        break;
      }

      raw += curr;
      wordEnd = units[idx]?.end ?? wordEnd;
      idx += 1;
    }

    words.push({
      raw,
      lower: toLowerStable(raw),
      casing: classifyWordCase(raw),
      start: wordStart,
      end: wordEnd,
    });

    // Consume separator characters until next word or end
    let sep = "";
    while (idx < units.length && !isWordChar(units[idx]?.ch ?? "")) {
      sep += units[idx]?.ch ?? "";
      idx += 1;
    }

    if (idx < units.length) {
      separators.push(sep);
    } else {
      trailing = sep;
    }
  }

  return {
    original: input,
    leading,
    words,
    separators,
    trailing,
  };
}

/**
 * Reconstruct the exact original string from a TokenizedIdentifier.
 */
export function joinIdentifier(tokenized: TokenizedIdentifier): string {
  if (tokenized.words.length === 0) {
    return tokenized.leading + tokenized.trailing;
  }
  let out = tokenized.leading;
  for (let i = 0; i < tokenized.words.length; i++) {
    out += tokenized.words[i]?.raw ?? "";
    if (i < tokenized.separators.length) {
      out += tokenized.separators[i] ?? "";
    }
  }
  out += tokenized.trailing;
  return out;
}
