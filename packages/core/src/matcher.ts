/**
 * Leftmost-longest, word-aligned brand matcher (P1.03, ADR-0003).
 *
 * Uses a Compressed-Alphabet Leftmost-Longest Aho-Corasick DFA:
 * - Alphabet compression maps all distinct code units appearing in compiled patterns to dense
 *   equivalence classes `1..numClasses-1` (with `0` representing all non-pattern code units).
 * - Full flat `Int32Array` transition table guarantees strict O(n) worst-case scan time with
 *   zero backtracking, regardless of overlapping prefixes or adversarial inputs.
 * - A minimal non-overlapping active-candidate queue resolves leftmost-longest word-aligned
 *   matches in a single forward pass using the Aho-Corasick depth invariant
 *   (`earliestFutureStart = (pos + 1) - depth[state]`).
 * - Lazy line/column/UTF-8 byte-offset cursor tracking means non-matching files incur zero
 *   cursor overhead.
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

export interface CompiledMatcher {
  readonly algorithm: "aho-corasick-dfa";
  readonly brand: BrandSpec;
  readonly patterns: readonly CompiledPattern[];
  readonly numStates: number;
  readonly numClasses: number;
  readonly asciiClass: Uint8Array;
  readonly nonAsciiClass: ReadonlyMap<number, number>;
  readonly rootAsciiTrans: Int32Array;
  readonly trans: Int32Array;
  readonly depth: Int32Array;
  readonly hasOutput: Uint8Array;
  readonly outputs: readonly (readonly CompiledPattern[] | undefined)[];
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
 * Compile brand forms + exact overrides into a single deterministic
 * Compressed-Alphabet Aho-Corasick DFA. Pattern input order never affects results.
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

  // 1. Alphabet compression: assign class 0 to all unused code units,
  //    1..asciiCount to used ASCII code units (always <= 128, fits Uint8Array),
  //    and remaining IDs to used non-ASCII UTF-16 code units.
  const asciiClass = new Uint8Array(128);
  const nonAsciiClass = new Map<number, number>();
  const usedAscii = new Set<number>();
  const usedNonAscii = new Set<number>();
  let maxPatternLen = 0;

  for (const pat of patterns) {
    if (pat.text.length === 0) continue;
    if (pat.text.length > maxPatternLen) maxPatternLen = pat.text.length;
    for (let i = 0; i < pat.text.length; i++) {
      const code = pat.text.charCodeAt(i);
      if (code < 128) {
        usedAscii.add(code);
      } else {
        usedNonAscii.add(code);
      }
    }
  }

  let nextClassId = 1;
  for (const code of [...usedAscii].sort((a, b) => a - b)) {
    asciiClass[code] = nextClassId++;
  }
  for (const code of [...usedNonAscii].sort((a, b) => a - b)) {
    nonAsciiClass.set(code, nextClassId++);
  }
  const numClasses = nextClassId;

  // 2. Build Trie over compressed character classes.
  const trieChildren: Map<number, number>[] = [new Map()];
  const depthList: number[] = [0];
  const directOutput: (CompiledPattern | undefined)[] = [undefined];

  for (const pat of patterns) {
    if (pat.text.length === 0) continue;
    let state = 0;
    for (let i = 0; i < pat.text.length; i++) {
      const code = pat.text.charCodeAt(i);
      const cls = code < 128 ? (asciiClass[code] ?? 0) : (nonAsciiClass.get(code) ?? 0);
      const children = trieChildren[state];
      let nextState = children?.get(cls);
      if (nextState === undefined) {
        nextState = trieChildren.length;
        children?.set(cls, nextState);
        trieChildren.push(new Map());
        depthList.push(i + 1);
        directOutput.push(undefined);
      }
      state = nextState;
    }
    const existing = directOutput[state];
    if (!existing || pat.priority > existing.priority) {
      directOutput[state] = pat;
    }
  }

  // 3. BFS to build failure links, full flat DFA transition table, and longest-first output lists.
  const numStates = trieChildren.length;
  const trans = new Int32Array(numStates * numClasses);
  const fail = new Int32Array(numStates);
  const depth = new Int32Array(depthList);
  const hasOutput = new Uint8Array(numStates);
  const outputs: (readonly CompiledPattern[] | undefined)[] = Array.from<
    readonly CompiledPattern[] | undefined
  >({ length: numStates });

  const queue: number[] = [];
  const rootChildren = trieChildren[0];
  if (rootChildren) {
    for (const [cls, child] of rootChildren.entries()) {
      trans[cls] = child;
      fail[child] = 0;
      queue.push(child);
    }
  }

  let qHead = 0;
  while (qHead < queue.length) {
    const s = queue[qHead++] ?? 0;
    const failState = fail[s] ?? 0;

    // Build longest-first output list: directOutput[s] has length depth[s], strictly longer
    // than any suffix output inherited from failState.
    const direct = directOutput[s];
    const inherited = outputs[failState];
    if (direct !== undefined && inherited !== undefined) {
      outputs[s] = [direct, ...inherited];
      hasOutput[s] = 1;
    } else if (direct !== undefined) {
      outputs[s] = [direct];
      hasOutput[s] = 1;
    } else if (inherited !== undefined) {
      outputs[s] = inherited;
      hasOutput[s] = 1;
    }

    const rowOffset = s * numClasses;
    const failRowOffset = failState * numClasses;
    const children = trieChildren[s];

    for (let c = 0; c < numClasses; c++) {
      const child = children?.get(c);
      if (child !== undefined) {
        trans[rowOffset + c] = child;
        fail[child] = trans[failRowOffset + c] ?? 0;
        queue.push(child);
      } else {
        trans[rowOffset + c] = trans[failRowOffset + c] ?? 0;
      }
    }
  }

  // 4. Encode DFA transitions as signed row offsets (`nextState * numClasses`, negated & minus 1
  //    when the destination state carries pattern outputs) to eliminate inner-loop multiplications
  //    and separate `hasOutput` loads. Also precompute single-lookup `rootAsciiTrans[0..127]`.
  for (let i = 0; i < trans.length; i++) {
    const targetState = trans[i] ?? 0;
    const offset = targetState * numClasses;
    trans[i] = hasOutput[targetState] === 1 ? -(offset + 1) : offset;
  }

  const rootAsciiTrans = new Int32Array(128);
  for (let code = 0; code < 128; code++) {
    rootAsciiTrans[code] = trans[asciiClass[code] ?? 0] ?? 0;
  }

  return {
    algorithm: "aho-corasick-dfa",
    brand,
    patterns,
    numStates,
    numClasses,
    asciiClass,
    nonAsciiClass,
    rootAsciiTrans,
    trans,
    depth,
    hasOutput,
    outputs,
    maxPatternLen,
  };
}

// ASCII character classification bitmask for O(1) zero-allocation boundary checks.
const ASCII_LOWER = 1;
const ASCII_UPPER = 2;
const ASCII_DIGIT = 4;
const ASCII_LETTER = ASCII_LOWER | ASCII_UPPER;
const ASCII_FLAGS = new Uint8Array(128);
for (let c = 97; c <= 122; c++) ASCII_FLAGS[c] = ASCII_LOWER;
for (let c = 65; c <= 90; c++) ASCII_FLAGS[c] = ASCII_UPPER;
for (let c = 48; c <= 57; c++) ASCII_FLAGS[c] = ASCII_DIGIT;

const ANSI_ESCAPED_PREFIXES = [
  "\\x1b",
  "\\x1B",
  "\\033",
  "\\e",
  "\\u001b",
  "\\u001B",
  "\\u{1b}",
  "\\u{1B}",
] as const;

function countPrecedingBackslashes(text: string, pos: number): number {
  let count = 0;
  let i = pos - 1;
  while (i >= 0 && text.charCodeAt(i) === 92) {
    count += 1;
    i -= 1;
  }
  return count;
}

function isInsideQuotesOnLine(text: string, pos: number): boolean {
  let lineStart = pos;
  const minStart = Math.max(0, pos - 512);
  while (
    lineStart > minStart &&
    text.charCodeAt(lineStart - 1) !== 10 &&
    text.charCodeAt(lineStart - 1) !== 13
  ) {
    lineStart -= 1;
  }
  let quote = 0;
  for (let i = lineStart; i < pos; i++) {
    const c = text.charCodeAt(i);
    if (quote !== 0) {
      if (c === 92 && i + 1 < pos) {
        i += 1;
        continue;
      }
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39 || c === 96) {
      quote = c;
    }
  }
  return quote !== 0;
}

/**
 * Detect whether `start` sits immediately after an escape sequence whose final byte is an ASCII
 * letter (e.g. ANSI CSI `\x1b[1;36m` or quoted `\n`, `\r`, `\t`). Bounded O(1) scan; rejects
 * double-escaped backslashes (`\\n`) and unquoted Windows paths (`C:\newapp`).
 */
function isLeftEscapeBoundary(text: string, start: number): boolean {
  if (start < 2) return false;
  const prevCode = text.charCodeAt(start - 1);

  // 1. Quoted string whitespace escapes: \n, \r, \t (odd number of preceding backslashes)
  if (prevCode === 110 || prevCode === 114 || prevCode === 116) {
    if (text.charCodeAt(start - 2) === 92) {
      const slashes = countPrecedingBackslashes(text, start - 1);
      if ((slashes & 1) === 1) {
        const slashPos = start - 2;
        const driveCode = slashPos >= 2 ? text.charCodeAt(slashPos - 2) : 0;
        const isWinDrive =
          slashPos >= 2 &&
          text.charCodeAt(slashPos - 1) === 58 &&
          driveCode < 128 &&
          ((ASCII_FLAGS[driveCode] ?? 0) & ASCII_LETTER) !== 0;
        if (!isWinDrive && isInsideQuotesOnLine(text, slashPos)) {
          return true;
        }
      }
    }
  }

  // 2. ANSI CSI escape sequence ending at start - 1:
  //    raw ESC `[` [0-9;:?]* [A-Za-z]  OR  escaped (\x1b|\033|\e|\u001b|\u{1b}) `[` [0-9;:?]* [A-Za-z]
  if (prevCode < 128 && ((ASCII_FLAGS[prevCode] ?? 0) & ASCII_LETTER) !== 0) {
    let i = start - 2;
    const minParam = Math.max(0, start - 26);
    while (i >= minParam) {
      const c = text.charCodeAt(i);
      if ((c >= 48 && c <= 57) || c === 59 || c === 58 || c === 63) {
        i -= 1;
      } else {
        break;
      }
    }
    if (i >= 1 && text.charCodeAt(i) === 91) {
      if (text.charCodeAt(i - 1) === 0x1b) {
        return true;
      }
      for (const prefix of ANSI_ESCAPED_PREFIXES) {
        const pStart = i - prefix.length;
        if (pStart >= 0 && text.startsWith(prefix, pStart)) {
          const slashes = countPrecedingBackslashes(text, pStart + 1);
          if ((slashes & 1) === 1) {
            return true;
          }
        }
      }
    }
  }

  return false;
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
  // Left boundary check
  if (start > 0) {
    const prevCode = text.charCodeAt(start - 1);
    if (prevCode < 128) {
      const prevFlags = ASCII_FLAGS[prevCode] ?? 0;
      if (prevFlags !== 0) {
        if (pat.style === "scope") {
          if (!isLeftEscapeBoundary(text, start)) return false;
        } else if (pat.startsWithWordChar) {
          const firstCode = pat.firstChar.charCodeAt(0);
          const firstFlags = firstCode < 128 ? (ASCII_FLAGS[firstCode] ?? 0) : -1;
          const caseBoundary =
            (prevFlags & ASCII_LOWER) !== 0 &&
            (firstFlags >= 0 ? (firstFlags & ASCII_UPPER) !== 0 : isUpperChar(pat.firstChar));
          const digitBoundary =
            ((prevFlags & ASCII_DIGIT) !== 0 &&
              (firstFlags >= 0
                ? (firstFlags & ASCII_LETTER) !== 0
                : isLetterChar(pat.firstChar))) ||
            ((prevFlags & ASCII_LETTER) !== 0 &&
              (firstFlags >= 0 ? (firstFlags & ASCII_DIGIT) !== 0 : isDigitChar(pat.firstChar)));
          if (!caseBoundary && !digitBoundary) {
            if (!isLeftEscapeBoundary(text, start)) {
              return false;
            }
          }
        }
      }
    } else {
      const prevChar = getCodePointBefore(text, start);
      if (pat.style === "scope") {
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
  }

  // Right boundary check
  if (end < text.length) {
    const nextCode = text.charCodeAt(end);
    if (nextCode < 128) {
      const nextFlags = ASCII_FLAGS[nextCode] ?? 0;
      if (nextFlags !== 0 && pat.endsWithWordChar) {
        const lastCode = pat.lastChar.charCodeAt(0);
        const lastFlags = lastCode < 128 ? (ASCII_FLAGS[lastCode] ?? 0) : -1;
        if (pat.isAllUpperLetters) {
          const digitBoundary =
            (lastFlags >= 0 ? (lastFlags & ASCII_LETTER) !== 0 : isLetterChar(pat.lastChar)) &&
            (nextFlags & ASCII_DIGIT) !== 0;
          if (!digitBoundary) return false;
        } else {
          const caseBoundary =
            (lastFlags >= 0 ? (lastFlags & ASCII_LOWER) !== 0 : isLowerChar(pat.lastChar)) &&
            (nextFlags & ASCII_UPPER) !== 0;
          const digitBoundary =
            ((lastFlags >= 0 ? (lastFlags & ASCII_LETTER) !== 0 : isLetterChar(pat.lastChar)) &&
              (nextFlags & ASCII_DIGIT) !== 0) ||
            ((lastFlags >= 0 ? (lastFlags & ASCII_DIGIT) !== 0 : isDigitChar(pat.lastChar)) &&
              (nextFlags & ASCII_LETTER) !== 0);
          if (!caseBoundary && !digitBoundary) {
            return false;
          }
        }
      }
    } else {
      const nextChar = getCodePointAt(text, end);
      if (pat.endsWithWordChar && isWordChar(nextChar)) {
        if (pat.isAllUpperLetters) {
          const digitBoundary = isLetterChar(pat.lastChar) && isDigitChar(nextChar);
          if (!digitBoundary) return false;
        } else {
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
  const prevCode = start > 0 ? text.charCodeAt(start - 1) : -1;
  const nextCode = end < text.length ? text.charCodeAt(end) : -1;

  if (pat.isAllUpperLetters) {
    if (prevCode === 45 || nextCode === 45) return "screaming-kebab";
    if (prevCode === 95 || nextCode === 95) return "joined-upper";
    return "joined-upper";
  }

  if (pat.isAllLowerLetters) {
    if (prevCode === 45 || nextCode === 45) return "kebab";
    if (prevCode === 95 || nextCode === 95) return "snake";
    if (prevCode === 46 || nextCode === 46) return "joined-lower";
    if (prevCode === 47 || nextCode === 47) return "kebab";
    return "camel";
  }

  if (isUpperChar(pat.firstChar)) {
    return "pascal";
  }

  return pat.style;
}

/**
 * Scan text using the Compressed-Alphabet Leftmost-Longest Aho-Corasick DFA.
 * Strict O(n) worst-case time complexity, zero backtracking, lazy line/col/UTF-8 cursor tracking.
 */
export function matchText(text: string, matcher: CompiledMatcher): RawMatch[] {
  const results: RawMatch[] = [];
  const len = text.length;
  if (len === 0 || matcher.maxPatternLen === 0) return results;

  const { asciiClass, nonAsciiClass, rootAsciiTrans, trans, depth, outputs, numClasses } = matcher;
  const hasNonAscii = nonAsciiClass.size > 0;

  // Lazy cursor state: only advanced when a confirmed match is emitted.
  let cursorPos = 0;
  let cursorByteOffset = 0;
  let cursorLine = 1;
  let cursorColumn = 1;

  const advanceCursorTo = (target: number): void => {
    while (cursorPos < target) {
      const code = text.charCodeAt(cursorPos);
      if (code === 10) {
        cursorLine += 1;
        cursorColumn = 1;
        cursorByteOffset += 1;
        cursorPos += 1;
      } else if (code < 128) {
        cursorColumn += 1;
        cursorByteOffset += 1;
        cursorPos += 1;
      } else {
        const { bytes, step } = charUtf8Bytes(text, cursorPos);
        cursorColumn += 1;
        cursorByteOffset += bytes;
        cursorPos += step;
      }
    }
  };

  // Zero-allocation parallel arrays for the strictly non-overlapping active candidate chain:
  // consumedUntil <= activeStart[h] < activeEnd[h] <= activeStart[h+1] ...
  const activeStart: number[] = [];
  const activeEnd: number[] = [];
  const activePat: CompiledPattern[] = [];
  let activeHead = 0;
  let activeLen = 0;
  let consumedUntil = 0;

  const emitAt = (idx: number): void => {
    const start = activeStart[idx] ?? 0;
    const end = activeEnd[idx] ?? 0;
    const pat = activePat[idx];
    if (!pat) return;

    advanceCursorTo(start);
    const matchByteStart = cursorByteOffset;
    const matchLine = cursorLine;
    const matchColumn = cursorColumn;
    advanceCursorTo(end);

    const resolvedStyle = inferSingleWordStyle(text, start, end, pat);
    results.push({
      charStart: start,
      charEnd: end,
      byteStart: matchByteStart,
      byteEnd: cursorByteOffset,
      line: matchLine,
      column: matchColumn,
      text: pat.text,
      style: resolvedStyle,
      nameRef: pat.nameRef,
      isSingleWord: pat.isSingleWord,
      ...(pat.extraKey !== undefined ? { extraKey: pat.extraKey } : {}),
      ...(pat.overrideTo !== undefined ? { overrideTo: pat.overrideTo } : {}),
    });
    consumedUntil = end;
  };

  const flushBefore = (earliestFutureStart: number): void => {
    while (activeHead < activeLen) {
      if (earliestFutureStart <= (activeStart[activeHead] ?? 0)) break;
      emitAt(activeHead);
      activeHead += 1;
    }
    if (activeHead === activeLen) {
      activeHead = 0;
      activeLen = 0;
    }
  };

  // `stateOffset` stores `stateId * numClasses` (0 = root).
  let stateOffset = 0;
  let pos = 0;

  while (pos < len) {
    let encodedNext = 0;

    // Ultra-fast skip loop at root with no pending candidates:
    // 1 single Int32Array lookup directly from ASCII charCode, zero multiplications, zero cursor updates.
    if (stateOffset === 0 && activeHead === activeLen) {
      while (pos < len) {
        const code = text.charCodeAt(pos);
        encodedNext =
          code < 128
            ? (rootAsciiTrans[code] ?? 0)
            : hasNonAscii
              ? (trans[nonAsciiClass.get(code) ?? 0] ?? 0)
              : 0;
        if (encodedNext !== 0) break;
        pos += 1;
      }
      if (pos >= len) break;
    } else {
      const code = text.charCodeAt(pos);
      const cls =
        code < 128 ? (asciiClass[code] ?? 0) : hasNonAscii ? (nonAsciiClass.get(code) ?? 0) : 0;
      encodedNext = trans[stateOffset + cls] ?? 0;
    }

    const end = pos + 1;

    if (encodedNext >= 0) {
      stateOffset = encodedNext;
    } else {
      stateOffset = -encodedNext - 1;
      const stateId = (stateOffset / numClasses) | 0;
      const pats = outputs[stateId];
      if (pats) {
        for (let pIdx = 0; pIdx < pats.length; pIdx++) {
          const pat = pats[pIdx];
          if (!pat) continue;
          const start = end - pat.text.length;
          if (start < consumedUntil) continue;

          let covered = false;
          let k = activeLen - 1;
          while (k >= activeHead) {
            const eStart = activeStart[k] ?? 0;
            if (eStart <= start) {
              if (eStart < start && start < (activeEnd[k] ?? 0)) {
                covered = true;
              }
              break;
            }
            k -= 1;
          }
          if (covered) continue;

          if (!isWordAligned(text, start, end, pat)) continue;

          if (k < activeHead) {
            activeStart[activeHead] = start;
            activeEnd[activeHead] = end;
            activePat[activeHead] = pat;
            activeLen = activeHead + 1;
          } else if (activeStart[k] === start) {
            activeEnd[k] = end;
            activePat[k] = pat;
            activeLen = k + 1;
          } else {
            const slot = k + 1;
            activeStart[slot] = start;
            activeEnd[slot] = end;
            activePat[slot] = pat;
            activeLen = slot + 1;
          }
          break;
        }
      }
    }

    if (activeHead < activeLen) {
      const stateId = stateOffset === 0 ? 0 : (stateOffset / numClasses) | 0;
      const earliestFutureStart = end - (depth[stateId] ?? 0);
      if (earliestFutureStart > (activeStart[activeHead] ?? 0)) {
        flushBefore(earliestFutureStart);
      }
    }

    pos += 1;
  }

  if (activeHead < activeLen) {
    flushBefore(len + 1);
  }

  return results;
}
