/**
 * Pure, ReDoS-safe syntactic context classifiers (P1.06, plans/03-domain-model.md).
 * Operates strictly on bounded windows around a match using linear scans and anchored
 * non-backtracking checks so pathological inputs run in O(1) per match.
 */
import type { ContextRole, FileKind, LocationKind, OccurrenceContext } from "./occurrence.js";

const MAX_WINDOW = 256;
const MAX_SNIPPET = 160;

/**
 * Escape terminal control characters from untrusted repo text before rendering in snippets.
 */
export function sanitizeTerminalText(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 0x09) {
      out += " ";
    } else if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    } else {
      out += input[i] ?? "";
    }
  }
  return out;
}

function getLineBounds(
  text: string,
  start: number,
  end: number,
): { lineStart: number; lineEnd: number } {
  let lineStart = start;
  const minStart = Math.max(0, start - MAX_WINDOW);
  while (
    lineStart > minStart &&
    text.charCodeAt(lineStart - 1) !== 10 &&
    text.charCodeAt(lineStart - 1) !== 13
  ) {
    lineStart -= 1;
  }
  let lineEnd = end;
  const maxEnd = Math.min(text.length, end + MAX_WINDOW);
  while (lineEnd < maxEnd && text.charCodeAt(lineEnd) !== 10 && text.charCodeAt(lineEnd) !== 13) {
    lineEnd += 1;
  }
  return { lineStart, lineEnd };
}

function isUrlChar(ch: string): boolean {
  if (ch.length === 0) return false;
  const c = ch.charCodeAt(0);
  if (c <= 0x20 || c >= 0x7f) return false;
  return !`"'\`<>()[]{}\\|,;`.includes(ch);
}

function extractTokenAround(
  line: string,
  relStart: number,
  relEnd: number,
): { token: string; tokenStart: number; tokenEnd: number } {
  let s = relStart;
  while (s > 0 && isUrlChar(line[s - 1] ?? "")) s -= 1;
  let e = relEnd;
  while (e < line.length && isUrlChar(line[e] ?? "")) e += 1;
  return { token: line.slice(s, e), tokenStart: s, tokenEnd: e };
}

function isInsideQuotes(line: string, pos: number): boolean {
  let quote: string | null = null;
  for (let i = 0; i < pos; i++) {
    const ch = line[i] ?? "";
    if (quote !== null) {
      if (ch === "\\" && i + 1 < pos) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
    } else if (ch === `"` || ch === "'" || ch === "`") {
      quote = ch;
    }
  }
  return quote !== null;
}

function isLineComment(line: string, relStart: number, fileKind: FileKind): boolean {
  const before = line.slice(0, relStart);
  const trimmed = before.trimStart();
  if (fileKind === "code" || fileKind === "config") {
    if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*"))
      return true;
    // Check inline // outside quotes
    let quote: string | null = null;
    for (let i = 0; i < before.length - 1; i++) {
      const ch = before[i] ?? "";
      if (quote !== null) {
        if (ch === "\\") {
          i += 1;
        } else if (ch === quote) {
          quote = null;
        }
      } else if (ch === `"` || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "/" && before[i + 1] === "/") {
        return true;
      }
    }
  }
  if (fileKind === "shell" || fileKind === "config") {
    if (trimmed.startsWith("#")) return true;
  }
  if (fileKind === "markup" && before.includes("<!--") && !before.includes("-->")) {
    return true;
  }
  return false;
}

function looksLikeEmail(token: string): boolean {
  const at = token.indexOf("@");
  if (at <= 0 || at === token.length - 1) return false;
  if (token.indexOf("@", at + 1) !== -1) return false;
  const local = token.slice(0, at);
  const domain = token.slice(at + 1);
  if (local.includes("/") || domain.includes("/")) return false;
  return /^[a-zA-Z0-9._+-]+$/.test(local) && /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(domain);
}

function classifyUrl(
  token: string,
  relStartInToken: number,
): { role: "url-host" | "url-path"; normalized: string } | null {
  const schemeIdx = token.indexOf("://");
  if (schemeIdx <= 0) return null;
  const scheme = token.slice(0, schemeIdx).toLowerCase();
  if (scheme !== "http" && scheme !== "https" && scheme !== "git" && scheme !== "ssh") {
    return null;
  }
  const hostStart = schemeIdx + 3;
  const slashAfterHost = token.indexOf("/", hostStart);
  const hostEnd = slashAfterHost === -1 ? token.length : slashAfterHost;
  const host = token.slice(hostStart, hostEnd).toLowerCase();
  if (host.length === 0 || !host.includes(".")) return null;

  if (relStartInToken < hostEnd) {
    return { role: "url-host", normalized: `${scheme}://${host}` };
  }
  const pathPart = token.slice(hostEnd);
  const segs = pathPart.split("/").filter(Boolean);
  const prefix = segs.slice(0, 2).join("/");
  return {
    role: "url-path",
    normalized: prefix.length > 0 ? `${scheme}://${host}/${prefix}/**` : `${scheme}://${host}/**`,
  };
}

function looksLikeImportLine(line: string, relStart: number): boolean {
  const before = line.slice(0, relStart);
  return (
    /\b(?:import|export)\b[^;\n]*\bfrom\s*["'`][^"'`]*$/.test(before) ||
    /\b(?:import|require)\(\s*["'`][^"'`]*$/.test(before) ||
    /^\s*import\s+["'`][^"'`]*$/.test(before)
  );
}

function looksLikeKeyValue(line: string, relStart: number, relEnd: number): "key" | "value" | null {
  const after = line.slice(relEnd).trimStart();
  const before = line.slice(0, relStart).trimEnd();
  if (after.startsWith(":") || after.startsWith(`":`) || after.startsWith(`':`)) {
    if (
      before.length === 0 ||
      before.endsWith("{") ||
      before.endsWith(",") ||
      before.endsWith(`"`) ||
      before.endsWith("'")
    ) {
      return "key";
    }
  }
  if (
    before.endsWith(":") ||
    before.endsWith(`:"`) ||
    before.endsWith(`:'`) ||
    before.endsWith(': "') ||
    before.endsWith(": '")
  ) {
    return "value";
  }
  return null;
}

function looksLikeScopedPackage(token: string): boolean {
  return /^@[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(token);
}

function looksLikeDomain(token: string): boolean {
  if (token.includes("/") || token.includes("@") || token.includes(":")) return false;
  const parts = token.split(".");
  if (parts.length < 2) return false;
  const tld = parts[parts.length - 1] ?? "";
  if (!/^[a-z]{2,12}$/i.test(tld)) return false;
  return parts.every((p) => /^[a-z0-9-]+$/i.test(p) && p.length > 0);
}

/**
 * Classify the syntactic context of a match without executing any code.
 */
export function classifyContext(
  text: string,
  charStart: number,
  charEnd: number,
  fileKind: FileKind,
  locationKind: LocationKind,
  structuredPath?: string,
): OccurrenceContext {
  if (locationKind === "path") {
    const cleanPath = sanitizeTerminalText(text);
    return {
      fileKind,
      role: "path-segment",
      isReferenceLike: false,
      snippet: cleanPath.slice(0, MAX_SNIPPET),
      lineText: cleanPath,
      normalizedPattern: `path:${cleanPath.split("/").slice(-1)[0] ?? cleanPath}`,
      ...(structuredPath !== undefined ? { structuredPath } : {}),
    };
  }

  const { lineStart, lineEnd } = getLineBounds(text, charStart, charEnd);
  const rawLine = text.slice(lineStart, lineEnd);
  const relStart = charStart - lineStart;
  const relEnd = charEnd - lineStart;
  const matchedText = text.slice(charStart, charEnd);

  const { token, tokenStart } = extractTokenAround(rawLine, relStart, relEnd);
  const relInToken = relStart - tokenStart;

  const snippetStart = Math.max(0, relStart - 40);
  const snippetEnd = Math.min(rawLine.length, relEnd + 40);
  const snippet = sanitizeTerminalText(rawLine.slice(snippetStart, snippetEnd).trim()).slice(
    0,
    MAX_SNIPPET,
  );
  const lineText = sanitizeTerminalText(rawLine);

  let role: ContextRole = "unknown";
  let isReferenceLike = false;
  let normalizedPattern = matchedText;

  // 1. Check URLs first (highest safety priority: external references)
  const urlInfo = classifyUrl(token, relInToken);
  if (urlInfo) {
    role = urlInfo.role;
    isReferenceLike = true;
    normalizedPattern = urlInfo.normalized;
  } else if (looksLikeEmail(token)) {
    role = "email";
    isReferenceLike = true;
    normalizedPattern = `email:${token.toLowerCase()}`;
  } else if (looksLikeImportLine(rawLine, relStart)) {
    role = "import-specifier";
    isReferenceLike = false;
    normalizedPattern = `import:${token}`;
  } else if (isLineComment(rawLine, relStart, fileKind)) {
    role = "comment";
    isReferenceLike = false;
    normalizedPattern = `comment:${matchedText}`;
  } else if (fileKind === "markdown" || fileKind === "text") {
    if (looksLikeDomain(token)) {
      role = "url-host";
      isReferenceLike = true;
      normalizedPattern = `domain:${token.toLowerCase()}`;
    } else {
      role = "prose";
      isReferenceLike = false;
      normalizedPattern = `prose:${matchedText}`;
    }
  } else if (fileKind === "config") {
    const kv = looksLikeKeyValue(rawLine, relStart, relEnd);
    if (looksLikeScopedPackage(token)) {
      role = "package-spec";
      isReferenceLike = false;
      normalizedPattern = `pkg:${token}`;
    } else if (kv !== null) {
      role = kv;
      normalizedPattern = `${kv}:${matchedText}`;
    } else if (isInsideQuotes(rawLine, relStart)) {
      role = "string-literal";
      normalizedPattern = `str:${matchedText}`;
    } else {
      role = "identifier";
      normalizedPattern = `id:${matchedText}`;
    }
  } else if (isInsideQuotes(rawLine, relStart)) {
    if (looksLikeScopedPackage(token)) {
      role = "package-spec";
      normalizedPattern = `pkg:${token}`;
    } else if (looksLikeDomain(token) && token.includes(".")) {
      role = "url-host";
      isReferenceLike = true;
      normalizedPattern = `domain:${token.toLowerCase()}`;
    } else {
      role = "string-literal";
      normalizedPattern = `str:${matchedText}`;
    }
  } else {
    role = "identifier";
    normalizedPattern = `id:${matchedText}`;
  }

  return {
    fileKind,
    role,
    isReferenceLike,
    snippet,
    lineText,
    normalizedPattern,
    ...(structuredPath !== undefined ? { structuredPath } : {}),
  };
}
