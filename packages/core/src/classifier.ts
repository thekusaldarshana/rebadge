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

const TRAILING_SENTENCE_PUNCT = ".!?:";

function extractTokenAround(
  line: string,
  relStart: number,
  relEnd: number,
): { token: string; tokenStart: number; tokenEnd: number } {
  let s = relStart;
  while (s > 0 && isUrlChar(line[s - 1] ?? "")) s -= 1;
  let e = relEnd;
  while (e < line.length && isUrlChar(line[e] ?? "")) e += 1;
  // Strip trailing sentence punctuation (e.g. `https://acme.example.com.`) without clipping the match itself
  while (e > relEnd && TRAILING_SENTENCE_PUNCT.includes(line[e - 1] ?? "")) {
    e -= 1;
  }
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

/**
 * Unambiguous bare DNS TLDs (excluding common source/package/asset extensions like
 * .sh, .md, .py, .rs, .js, .ts, .go, .cc, .so, .pl, .pub, .sig, .zip, .mov, .in).
 * URLs with explicit schemes (https://brand.sh) are always handled earlier by classifyUrl().
 */
const BARE_DOMAIN_TLDS = new Set([
  "com",
  "org",
  "net",
  "edu",
  "gov",
  "mil",
  "int",
  "io",
  "dev",
  "app",
  "ai",
  "co",
  "cloud",
  "tech",
  "xyz",
  "info",
  "biz",
  "site",
  "online",
  "tools",
  "codes",
  "software",
  "systems",
  "network",
  "digital",
  "studio",
  "design",
  "agency",
  "ventures",
  "labs",
  "works",
  "page",
  "wiki",
  "blog",
  "news",
  "chat",
  "social",
  "email",
  "support",
  "domains",
  "host",
  "hosting",
  "space",
  "world",
  "zone",
  "earth",
  "life",
  "live",
  "link",
  "click",
  "today",
  "guide",
  "academy",
  "foundation",
  "community",
  "company",
  "consulting",
  "solutions",
  "engineering",
  "technology",
  "example",
  "invalid",
  "uk",
  "de",
  "fr",
  "jp",
  "au",
  "ca",
  "nl",
  "se",
  "ch",
  "es",
  "eu",
  "br",
  "kr",
  "sg",
  "nz",
  "be",
  "dk",
  "fi",
  "no",
  "pt",
  "cz",
  "ie",
  "il",
  "za",
  "mx",
  "tw",
  "hk",
  "gg",
  "fm",
  "tv",
  "me",
  "ly",
  "is",
  "it",
]);

/**
 * Leading labels that unconditionally indicate a reverse-DNS bundle/application identifier
 * when followed by at least two more dot-separated segments (e.g. `com.acme.desktop`).
 */
const STRONG_REVERSE_DNS_ROOTS = new Set(["com", "org", "net", "edu", "gov", "mil"]);

/**
 * Leading TLD labels that indicate a reverse-DNS identifier when there are >= 3 segments
 * and the final segment is NOT itself a bare DNS TLD (e.g. `dev.owner.brand`, `io.owner.brand`),
 * distinguishing them from subdomains like `dev.brand.com` or `app.brand.io`.
 */
const CONTEXTUAL_REVERSE_DNS_ROOTS = new Set([
  "io",
  "dev",
  "app",
  "co",
  "me",
  "ai",
  "uk",
  "de",
  "fr",
  "jp",
  "au",
  "ca",
  "nl",
  "eu",
  "ch",
  "se",
  "cloud",
  "tech",
  "gg",
]);

/**
 * Contextual reverse-DNS roots that are country/registry TLDs rather than common HTTP subdomain
 * prefixes (unlike `dev.`, `app.`, `cloud.`, `tech.`).
 */
const NON_SUBDOMAIN_REVERSE_DNS_ROOTS = new Set([
  "io",
  "co",
  "me",
  "ai",
  "uk",
  "de",
  "fr",
  "jp",
  "au",
  "ca",
  "nl",
  "eu",
  "ch",
  "se",
  "gg",
]);

/**
 * Common build-flavor / sub-app suffixes on reverse-DNS bundle IDs that also appear in
 * BARE_DOMAIN_TLDS (e.g. `dev.owner.product.dev`, `io.owner.product.app`).
 */
const BUNDLE_FLAVOR_TLD_OVERLAPS = new Set([
  "dev",
  "app",
  "cloud",
  "studio",
  "tools",
  "labs",
  "live",
  "chat",
  "space",
  "systems",
  "software",
  "network",
]);

const BUNDLE_ID_CONTEXT_RE =
  /\b(?:appId|bundleId|bundleIdentifier|applicationId|CFBundleIdentifier|app_id|bundle_id|application_id|APP_ID|BUNDLE_ID|APPLICATION_ID)\b/i;

/**
 * Standard generic URI schemes that are never brand-owned custom deep-link protocols.
 */
const STANDARD_URI_SCHEMES = new Set([
  "http",
  "https",
  "git",
  "ssh",
  "ws",
  "wss",
  "ftp",
  "ftps",
  "file",
  "data",
  "blob",
  "about",
  "mailto",
  "tel",
  "urn",
]);

/**
 * File extensions that must never be mistaken for the final segment of a reverse-DNS bundle ID.
 */
const NON_BUNDLE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "json",
  "jsonc",
  "yaml",
  "yml",
  "toml",
  "xml",
  "plist",
  "md",
  "mdx",
  "txt",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "cmd",
  "bat",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "ico",
  "icns",
  "icon",
  "dmg",
  "zip",
  "gz",
  "tgz",
  "tar",
  "exe",
  "msi",
  "deb",
  "rpm",
  "pkg",
  "pub",
  "sig",
  "lock",
  "log",
  "map",
  "css",
  "scss",
  "html",
  "htm",
  "sql",
  "sqlite",
  "db",
  "py",
  "rs",
  "go",
  "rb",
  "php",
  "java",
  "kt",
  "swift",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "gradle",
  "kts",
  "pbxproj",
  "service",
  "timer",
  "xcodeproj",
  "imageset",
]);

const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const BUNDLE_LABEL_RE = /^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/;

function looksLikeEmail(token: string): boolean {
  const at = token.indexOf("@");
  if (at <= 0 || at === token.length - 1) return false;
  if (token.indexOf("@", at + 1) !== -1) return false;
  const local = token.slice(0, at);
  const domain = token.slice(at + 1);
  if (local.includes("/") || domain.includes("/")) return false;
  if (!/^[a-zA-Z0-9._+-]+$/.test(local)) return false;
  // Reject semver package specs like `pkg@1.2.3` or `pkg@0.0.39-nightly.20260905.1286`
  if (/^v?\d+\.\d+/.test(domain)) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1] ?? "";
  // DNS TLDs are purely alphabetic (never numeric version segments like `.29` or `.1286`)
  if (!/^[a-zA-Z]{2,24}$/.test(tld)) return false;
  return labels.every((l) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(l));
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

function classifyCustomUrlScheme(token: string, relStartInToken: number): string | null {
  const schemeIdx = token.indexOf("://");
  if (schemeIdx <= 0 || relStartInToken >= schemeIdx) return null;
  const scheme = token.slice(0, schemeIdx).toLowerCase();
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) return null;
  if (STANDARD_URI_SCHEMES.has(scheme)) return null;
  return `url-scheme:${scheme}://`;
}

function looksLikeReverseDnsBundleId(token: string, rawLine?: string): boolean {
  if (token.includes("/") || token.includes("@") || token.includes(":")) return false;
  const parts = token.split(".");
  if (parts.length < 3) return false;
  // Require strictly lowercase labels to avoid matching PascalCase/camelCase code expressions
  if (!parts.every((p) => BUNDLE_LABEL_RE.test(p))) return false;
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (NON_BUNDLE_EXTENSIONS.has(last)) return false;
  if (STRONG_REVERSE_DNS_ROOTS.has(first)) {
    return !STRONG_REVERSE_DNS_ROOTS.has(last);
  }
  if (CONTEXTUAL_REVERSE_DNS_ROOTS.has(first)) {
    // Distinguish `dev.owner.brand` (reverse-DNS) from `dev.brand.com` (normal subdomain)
    if (!BARE_DOMAIN_TLDS.has(last)) return true;
    if (!STRONG_REVERSE_DNS_ROOTS.has(last)) {
      // 4+ segment flavor-suffixed reverse-DNS IDs like `dev.owner.brand.dev`, `app.owner.brand.app`, `io.owner.brand.dev`
      if (parts.length >= 4) {
        if (first === last) return true;
        if (NON_SUBDOMAIN_REVERSE_DNS_ROOTS.has(first) && BUNDLE_FLAVOR_TLD_OVERLAPS.has(last)) {
          return true;
        }
      }
      // Explicit bundle/app ID assignment context on the line (e.g. `appId: "app.owner.brand.dev"`)
      if (rawLine && BUNDLE_ID_CONTEXT_RE.test(rawLine) && BUNDLE_FLAVOR_TLD_OVERLAPS.has(last)) {
        return true;
      }
    }
  }
  return false;
}

function looksLikeDomain(token: string, rawLine?: string): boolean {
  if (token.includes("/") || token.includes("@") || token.includes(":")) return false;
  const parts = token.split(".");
  if (parts.length < 2) return false;
  // Bare domains in prose/strings must be lowercase DNS labels (rejects FooBar.baz, Brand.AppImage)
  if (!parts.every((p) => DNS_LABEL_RE.test(p))) return false;
  if (looksLikeReverseDnsBundleId(token, rawLine)) return false;
  const tld = parts[parts.length - 1] ?? "";
  return BARE_DOMAIN_TLDS.has(tld);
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
  const customUrlScheme = urlInfo ? null : classifyCustomUrlScheme(token, relInToken);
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
  } else if (customUrlScheme !== null) {
    role =
      fileKind === "markdown" || fileKind === "text"
        ? "prose"
        : isInsideQuotes(rawLine, relStart)
          ? "string-literal"
          : fileKind === "config"
            ? (looksLikeKeyValue(rawLine, relStart, relEnd) ?? "value")
            : "string-literal";
    isReferenceLike = false;
    normalizedPattern = customUrlScheme;
  } else if (fileKind === "markdown" || fileKind === "text") {
    if (looksLikeReverseDnsBundleId(token, rawLine)) {
      role = "prose";
      isReferenceLike = false;
      normalizedPattern = `bundle-id:${token.toLowerCase()}`;
    } else if (looksLikeDomain(token, rawLine)) {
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
    } else if (looksLikeReverseDnsBundleId(token, rawLine)) {
      role = kv ?? (isInsideQuotes(rawLine, relStart) ? "string-literal" : "value");
      isReferenceLike = false;
      normalizedPattern = `bundle-id:${token.toLowerCase()}`;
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
    } else if (looksLikeReverseDnsBundleId(token, rawLine)) {
      role = "string-literal";
      isReferenceLike = false;
      normalizedPattern = `bundle-id:${token.toLowerCase()}`;
    } else if (looksLikeDomain(token, rawLine)) {
      role = "url-host";
      isReferenceLike = true;
      normalizedPattern = `domain:${token.toLowerCase()}`;
    } else {
      role = "string-literal";
      normalizedPattern = `str:${matchedText}`;
    }
  } else if (
    (fileKind === "markup" || fileKind === "shell") &&
    looksLikeReverseDnsBundleId(token, rawLine)
  ) {
    role = "string-literal";
    isReferenceLike = false;
    normalizedPattern = `bundle-id:${token.toLowerCase()}`;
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
