/**
 * Repository inventory: file enumeration (git ls-files or VFS walk),
 * .gitattributes parsing, binary sniffing, encoding/BOM/EOL detection,
 * generated/minified detection, and resource limits (P2.03).
 */
import { compileGlobList, RebadgeError, sha256Hex, type FileKind } from "@rebadge/core";
import type { ResolvedPresetData } from "@rebadge/presets";
import type { FileSystem, Vcs } from "./ports.js";

export type FileEncoding = "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" | "binary" | "unknown";
export type LineEnding = "lf" | "crlf" | "mixed" | "none";

export interface InventoryLimits {
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
  readonly maxOccurrencesPerFile: number;
}

export const DEFAULT_INVENTORY_LIMITS: InventoryLimits = {
  maxFileBytes: 5_000_000,
  maxTotalBytes: 200_000_000,
  maxOccurrencesPerFile: 50_000,
};

export interface InventoryEntry {
  readonly path: string;
  readonly size: number;
  readonly mode: number;
  readonly isSymlink: boolean;
  readonly fileKind: FileKind;
  readonly encoding: FileEncoding;
  readonly eol: LineEnding;
  readonly contentHash: string;
  readonly editable: boolean;
  readonly skipReason?: string;
  readonly isLockfile: boolean;
  readonly lockfileEcosystem?: string;
  readonly regenerateCmd?: readonly string[];
  readonly isGenerated: boolean;
  readonly isBinary: boolean;
  readonly text?: string;
}

export interface InventoryResult {
  readonly source: "git" | "walk";
  readonly entries: readonly InventoryEntry[];
  readonly editableEntries: readonly InventoryEntry[];
  readonly skippedEntries: readonly InventoryEntry[];
  readonly allPaths: readonly string[];
  readonly untrackedSkipped: readonly string[];
  readonly treeHash: string;
  readonly totalBytesRead: number;
  readonly warnings: readonly string[];
}

export interface InventoryOptions {
  readonly vfs: FileSystem;
  readonly vcs?: Vcs;
  readonly presetData: ResolvedPresetData;
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
  readonly limits?: Partial<InventoryLimits>;
  readonly useGit?: boolean;
  readonly includeUntracked?: boolean;
}

interface GitAttributeRule {
  readonly pattern: string;
  readonly binary?: boolean;
  readonly generated?: boolean;
}

function parseGitAttributes(raw: string): readonly GitAttributeRule[] {
  const rules: GitAttributeRule[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split(/\s+/);
    const pattern = parts[0];
    if (!pattern || parts.length < 2) continue;
    let binary: boolean | undefined;
    let generated: boolean | undefined;
    for (const attr of parts.slice(1)) {
      if (attr === "binary" || attr === "-text") binary = true;
      else if (attr === "text" || attr === "-binary") binary = false;
      else if (attr === "linguist-generated" || attr === "linguist-generated=true") {
        generated = true;
      }
    }
    if (binary !== undefined || generated !== undefined) {
      rules.push({
        pattern,
        ...(binary !== undefined ? { binary } : {}),
        ...(generated !== undefined ? { generated } : {}),
      });
    }
  }
  return rules;
}

function getExtension(filePath: string): string {
  const base = filePath.slice(filePath.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot).toLowerCase();
}

function getBasename(filePath: string): string {
  return filePath.slice(filePath.lastIndexOf("/") + 1);
}

/**
 * Decode raw bytes with strict encoding detection:
 * - UTF-8 BOM (EF BB BF)
 * - UTF-16 LE BOM (FF FE)
 * - UTF-16 BE BOM (FE FF)
 * - Strict UTF-8 validation via TextDecoder({ fatal: true })
 * - NUL-byte sniffing for binary files
 */
export function decodeBytes(bytes: Uint8Array): {
  readonly encoding: FileEncoding;
  readonly text?: string;
  readonly eol: LineEnding;
} {
  if (bytes.length === 0) {
    return { encoding: "utf-8", text: "", eol: "none" };
  }

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    try {
      const dec = new TextDecoder("utf-8", { fatal: true });
      const text = dec.decode(bytes.subarray(3));
      return { encoding: "utf-8-bom", text, eol: detectLineEnding(text) };
    } catch {
      return { encoding: "binary", eol: "none" };
    }
  }

  // UTF-16 LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    // Reject UTF-32 LE BOM (FF FE 00 00)
    if (bytes.length >= 4 && bytes[2] === 0x00 && bytes[3] === 0x00) {
      return { encoding: "unknown", eol: "none" };
    }
    try {
      const dec = new TextDecoder("utf-16le", { fatal: true });
      const text = dec.decode(bytes.subarray(2));
      return { encoding: "utf-16le", text, eol: detectLineEnding(text) };
    } catch {
      return { encoding: "unknown", eol: "none" };
    }
  }

  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      const dec = new TextDecoder("utf-16be", { fatal: true });
      const text = dec.decode(bytes.subarray(2));
      return { encoding: "utf-16be", text, eol: detectLineEnding(text) };
    } catch {
      return { encoding: "unknown", eol: "none" };
    }
  }

  // Content sniff first 8KB for NUL bytes (fast binary heuristic)
  const sniffLen = Math.min(bytes.length, 8192);
  let controlBytes = 0;
  for (let i = 0; i < sniffLen; i++) {
    const b = bytes[i];
    if (b === undefined) continue;
    if (b === 0) {
      return { encoding: "binary", eol: "none" };
    }
    if (b < 0x09 || (b > 0x0d && b < 0x20)) {
      controlBytes++;
    }
  }
  if (sniffLen > 32 && controlBytes / sniffLen > 0.15) {
    return { encoding: "binary", eol: "none" };
  }

  try {
    const dec = new TextDecoder("utf-8", { fatal: true });
    const text = dec.decode(bytes);
    return { encoding: "utf-8", text, eol: detectLineEnding(text) };
  } catch {
    return { encoding: "unknown", eol: "none" };
  }
}

export function detectLineEnding(text: string): LineEnding {
  let crlf = 0;
  let lfOnly = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      if (i > 0 && text.charCodeAt(i - 1) === 13) {
        crlf++;
      } else {
        lfOnly++;
      }
    }
  }
  if (crlf === 0 && lfOnly === 0) return "none";
  if (crlf > 0 && lfOnly === 0) return "crlf";
  if (lfOnly > 0 && crlf === 0) return "lf";
  return "mixed";
}

/**
 * Re-encode text preserving original BOM/encoding and normalizing EOL if original was uniform CRLF.
 */
export function encodeWithOriginalFormat(
  text: string,
  encoding: FileEncoding,
  originalEol: LineEnding,
): Uint8Array {
  let normalized = text;
  if (originalEol === "crlf") {
    normalized = text.replace(/\r?\n/g, "\r\n");
  } else if (originalEol === "lf") {
    normalized = text.replace(/\r\n/g, "\n");
  }

  if (encoding === "utf-8-bom") {
    const body = new TextEncoder().encode(normalized);
    const out = new Uint8Array(3 + body.length);
    out[0] = 0xef;
    out[1] = 0xbb;
    out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }

  if (encoding === "utf-16le") {
    const out = new Uint8Array(2 + normalized.length * 2);
    out[0] = 0xff;
    out[1] = 0xfe;
    for (let i = 0; i < normalized.length; i++) {
      const code = normalized.charCodeAt(i);
      out[2 + i * 2] = code & 0xff;
      out[2 + i * 2 + 1] = (code >> 8) & 0xff;
    }
    return out;
  }

  if (encoding === "utf-16be") {
    const out = new Uint8Array(2 + normalized.length * 2);
    out[0] = 0xfe;
    out[1] = 0xff;
    for (let i = 0; i < normalized.length; i++) {
      const code = normalized.charCodeAt(i);
      out[2 + i * 2] = (code >> 8) & 0xff;
      out[2 + i * 2 + 1] = code & 0xff;
    }
    return out;
  }

  return new TextEncoder().encode(normalized);
}

function isMinifiedText(text: string): boolean {
  if (text.length < 4096) return false;
  const firstNewline = text.indexOf("\n");
  const firstLineLen = firstNewline === -1 ? text.length : firstNewline;
  if (firstLineLen > 2000) return true;
  const lines = text.split("\n");
  if (lines.length <= 5 && text.length / lines.length > 1500) {
    return true;
  }
  return false;
}

function isHeaderCommentLine(
  trimmed: string,
  fileKind: FileKind,
  inBlockComment: boolean,
  inFrontmatter: boolean,
): boolean {
  if (inBlockComment) return true;
  if (trimmed.startsWith("<!--")) return true;
  if (fileKind === "markdown") {
    return inFrontmatter && trimmed.startsWith("#");
  }
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("--") ||
    trimmed.startsWith(";") ||
    trimmed.startsWith("%") ||
    trimmed.startsWith("::") ||
    /^rem\b/i.test(trimmed)
  );
}

function hasGeneratedMarker(text: string, markers: readonly string[], fileKind: FileKind): boolean {
  if (markers.length === 0) return false;
  const lowerMarkers = markers.map((m) => m.toLowerCase());
  const lines = text.slice(0, 1024).split(/\r?\n/).slice(0, 15);
  let inBlockComment = false;
  let inFrontmatter = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (fileKind === "markdown") {
      if (i === 0 && trimmed === "---") {
        inFrontmatter = true;
        continue;
      }
      if (inFrontmatter && (trimmed === "---" || trimmed === "...")) {
        inFrontmatter = false;
        continue;
      }
    }

    if (isHeaderCommentLine(trimmed, fileKind, inBlockComment, inFrontmatter)) {
      const lower = trimmed.toLowerCase();
      for (const m of lowerMarkers) {
        if (lower.includes(m)) return true;
      }
    }

    if (!inBlockComment) {
      if (
        (trimmed.startsWith("/*") && !trimmed.includes("*/")) ||
        (trimmed.startsWith("<!--") && !trimmed.includes("-->"))
      ) {
        inBlockComment = true;
      }
    } else if (trimmed.includes("*/") || trimmed.includes("-->")) {
      inBlockComment = false;
    }
  }
  return false;
}

function resolveFileKind(relPath: string, presetData: ResolvedPresetData): FileKind {
  const ext = getExtension(relPath);
  const mappedKind = ext ? presetData.fileKindByExtension[ext] : undefined;
  if (mappedKind) {
    return mappedKind;
  }
  const base = getBasename(relPath).toLowerCase();
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "config";
  if (base === "makefile" || base === "justfile") return "shell";
  if (base === "license" || base === "notice" || base === "copying" || base === "authors") {
    return "text";
  }
  return "unknown";
}

async function walkFileSystem(
  vfs: FileSystem,
  ignoreMatcher: (p: string) => boolean,
  warnings?: string[],
): Promise<string[]> {
  const results: string[] = [];
  const stack: string[] = [""];

  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) break;
    const entries = await vfs.listDir(dir);
    // Do not descend into nested git repositories (submodules, vendored checkouts, etc.),
    // matching `git ls-files` behavior universally.
    if (dir !== "" && entries.some((e) => e.name === ".git")) {
      warnings?.push(`Skipping nested git repository "${dir}".`);
      continue;
    }
    for (const entry of entries) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      if (ignoreMatcher(rel) || (entry.isDirectory && ignoreMatcher(`${rel}/`))) {
        continue;
      }
      if (entry.isDirectory && !entry.isSymbolicLink) {
        stack.push(rel);
      } else {
        results.push(rel);
      }
    }
  }

  return results.sort();
}

/**
 * List repository file paths without reading file contents (fast path for `init` adapter detection).
 */
export async function listRepoPaths(
  vfs: FileSystem,
  vcs?: Vcs,
  ignoreGlobs: readonly string[] = [],
  useGit = true,
): Promise<readonly string[]> {
  const ignoreMatcher = compileGlobList(ignoreGlobs);
  if (useGit && vcs && (await vcs.isGitRepo())) {
    return [...(await vcs.lsFiles())].filter((p) => !ignoreMatcher(p)).sort();
  }
  return walkFileSystem(vfs, ignoreMatcher);
}

/**
 * Build a deterministic repository inventory with encoding/BOM/EOL/binary/generated typing.
 */
export async function buildInventory(options: InventoryOptions): Promise<InventoryResult> {
  const { vfs, vcs, presetData } = options;
  const limits: InventoryLimits = {
    ...DEFAULT_INVENTORY_LIMITS,
    ...options.limits,
  };
  const warnings: string[] = [];

  const ignorePatterns = [...presetData.ignoreGlobs, ...(options.excludeGlobs ?? [])];
  const ignoreMatcher = compileGlobList(ignorePatterns);
  const includeMatcher =
    options.includeGlobs && options.includeGlobs.length > 0
      ? compileGlobList(options.includeGlobs)
      : null;

  // Load .gitattributes if present
  let gitAttrRules: readonly GitAttributeRule[] = [];
  if (await vfs.exists(".gitattributes")) {
    try {
      const rawBytes = await vfs.readBytes(".gitattributes");
      const decoded = decodeBytes(rawBytes);
      if (decoded.text) {
        gitAttrRules = parseGitAttributes(decoded.text);
      }
    } catch {
      warnings.push("Could not parse .gitattributes; proceeding with default sniffing.");
    }
  }
  const compiledGitAttrs = gitAttrRules.map((rule) => ({
    rule,
    matcher: compileGlobList([rule.pattern, `**/${rule.pattern}`]),
  }));

  const generatedGlobMatcher = compileGlobList(presetData.generatedGlobs);
  const lockfileMatchers = presetData.lockfiles.map((lf) => ({
    entry: lf,
    matcher: compileGlobList([lf.glob]),
  }));

  let source: "git" | "walk" = "walk";
  let rawPaths: string[];
  let untrackedSkipped: string[] = [];
  if (options.useGit !== false && vcs && (await vcs.isGitRepo())) {
    source = "git";
    const tracked = await vcs.lsFiles();
    const untrackedRaw = vcs.lsUntrackedFiles ? await vcs.lsUntrackedFiles() : [];
    const untrackedFiltered = untrackedRaw.filter(
      (p) => !ignoreMatcher(p) && (!includeMatcher || includeMatcher(p)),
    );
    if (options.includeUntracked) {
      rawPaths = [...new Set([...tracked, ...untrackedFiltered])].sort();
    } else {
      rawPaths = [...tracked].sort();
      untrackedSkipped = untrackedFiltered;
      if (untrackedSkipped.length > 0) {
        const sample = untrackedSkipped.slice(0, 3).join(", ");
        const suffix = untrackedSkipped.length > 3 ? ", ..." : "";
        warnings.push(
          `Skipped ${untrackedSkipped.length} untracked non-ignored file(s) in git repo (${sample}${suffix}). Stage them or pass --include-untracked (or set paths.includeUntracked: true) to include them.`,
        );
      }
    }
  } else {
    rawPaths = await walkFileSystem(vfs, ignoreMatcher, warnings);
  }

  const entries: InventoryEntry[] = [];
  let totalBytesRead = 0;

  for (const relPath of rawPaths) {
    if (ignoreMatcher(relPath)) continue;
    if (includeMatcher && !includeMatcher(relPath)) continue;

    let lst;
    try {
      lst = await vfs.lstat(relPath);
    } catch {
      // Deleted in working tree but still tracked in git index
      continue;
    }

    if (lst.isDirectory) continue;

    if (lst.isSymbolicLink) {
      let target = "";
      try {
        target = await vfs.readlink(relPath);
      } catch {
        target = "<unreadable>";
      }
      entries.push({
        path: relPath,
        size: lst.size,
        mode: lst.mode,
        isSymlink: true,
        fileKind: "unknown",
        encoding: "unknown",
        eol: "none",
        contentHash: sha256Hex(`symlink:${target}`),
        editable: false,
        skipReason: "symlink",
        isLockfile: false,
        isGenerated: false,
        isBinary: false,
      });
      continue;
    }

    // Check lockfile match
    const matchedLockfile = lockfileMatchers.find((m) => m.matcher(relPath))?.entry;

    // Check size limit before reading bytes
    if (lst.size > limits.maxFileBytes) {
      warnings.push(
        `Skipping "${relPath}" (${lst.size} bytes exceeds maxFileBytes=${limits.maxFileBytes}).`,
      );
      entries.push({
        path: relPath,
        size: lst.size,
        mode: lst.mode,
        isSymlink: false,
        fileKind: resolveFileKind(relPath, presetData),
        encoding: "unknown",
        eol: "none",
        contentHash: sha256Hex(`oversize:${relPath}:${lst.size}`),
        editable: false,
        skipReason: "exceeds-max-file-bytes",
        isLockfile: Boolean(matchedLockfile),
        ...(matchedLockfile ? { lockfileEcosystem: matchedLockfile.manager } : {}),
        ...(matchedLockfile
          ? { regenerateCmd: [matchedLockfile.command, ...matchedLockfile.args] }
          : {}),
        isGenerated: false,
        isBinary: false,
      });
      continue;
    }

    if (totalBytesRead + lst.size > limits.maxTotalBytes) {
      throw new RebadgeError({
        code: "E_CONFIG_INVALID",
        message: `Total repository bytes read exceeds limit (${limits.maxTotalBytes} bytes).`,
        remediation:
          "Narrow scope with `paths.include`/`paths.exclude` or increase `limits.maxTotalBytes`.",
      });
    }

    const bytes = await vfs.readBytes(relPath);
    totalBytesRead += bytes.length;
    const contentHash = sha256Hex(bytes);

    // .gitattributes overrides
    let attrBinary: boolean | undefined;
    let attrGenerated: boolean | undefined;
    for (const item of compiledGitAttrs) {
      if (item.matcher(relPath)) {
        if (item.rule.binary !== undefined) attrBinary = item.rule.binary;
        if (item.rule.generated !== undefined) attrGenerated = item.rule.generated;
      }
    }

    const ext = getExtension(relPath);
    const extIsBinary = presetData.binaryExtensions.has(ext);
    const decoded =
      attrBinary === true || (attrBinary !== false && extIsBinary)
        ? { encoding: "binary" as const, eol: "none" as const }
        : decodeBytes(bytes);

    const isBinary = decoded.encoding === "binary";
    const isUnknownEncoding = decoded.encoding === "unknown";

    if (isBinary) {
      entries.push({
        path: relPath,
        size: bytes.length,
        mode: lst.mode,
        isSymlink: false,
        fileKind: "binary",
        encoding: "binary",
        eol: "none",
        contentHash,
        editable: false,
        skipReason: "binary",
        isLockfile: false,
        isGenerated: false,
        isBinary: true,
      });
      continue;
    }

    if (isUnknownEncoding || decoded.text === undefined) {
      warnings.push(
        `Skipping "${relPath}" because its text encoding is not supported UTF-8/UTF-16.`,
      );
      entries.push({
        path: relPath,
        size: bytes.length,
        mode: lst.mode,
        isSymlink: false,
        fileKind: "unknown",
        encoding: "unknown",
        eol: "none",
        contentHash,
        editable: false,
        skipReason: "unsupported-encoding",
        isLockfile: Boolean(matchedLockfile),
        ...(matchedLockfile ? { lockfileEcosystem: matchedLockfile.manager } : {}),
        ...(matchedLockfile
          ? { regenerateCmd: [matchedLockfile.command, ...matchedLockfile.args] }
          : {}),
        isGenerated: false,
        isBinary: false,
      });
      continue;
    }

    if (matchedLockfile) {
      entries.push({
        path: relPath,
        size: bytes.length,
        mode: lst.mode,
        isSymlink: false,
        fileKind: "lockfile",
        encoding: decoded.encoding,
        eol: decoded.eol,
        contentHash,
        editable: false,
        skipReason: "lockfile-regenerate-only",
        isLockfile: true,
        lockfileEcosystem: matchedLockfile.manager,
        regenerateCmd: [matchedLockfile.command, ...matchedLockfile.args],
        isGenerated: true,
        isBinary: false,
      });
      continue;
    }

    const resolvedKind = resolveFileKind(relPath, presetData);
    const isGenerated =
      attrGenerated === true ||
      generatedGlobMatcher(relPath) ||
      hasGeneratedMarker(decoded.text, presetData.generatedMarkers, resolvedKind) ||
      isMinifiedText(decoded.text);

    const baseFileKind = isGenerated ? "generated" : resolvedKind;
    const editable = !isGenerated;

    entries.push({
      path: relPath,
      size: bytes.length,
      mode: lst.mode,
      isSymlink: false,
      fileKind: baseFileKind,
      encoding: decoded.encoding,
      eol: decoded.eol,
      contentHash,
      editable,
      ...(isGenerated ? { skipReason: "generated-or-minified" } : {}),
      isLockfile: false,
      isGenerated,
      isBinary: false,
      text: decoded.text,
    });
  }

  // Compute deterministic treeHash over sorted (path, contentHash, mode)
  const treeHashInput = entries.map((e) => `${e.path}\0${e.contentHash}\0${e.mode}`).join("\n");
  const treeHash = sha256Hex(treeHashInput);

  return {
    source,
    entries,
    editableEntries: entries.filter((e) => e.editable),
    skippedEntries: entries.filter((e) => !e.editable),
    allPaths: entries.map((e) => e.path),
    untrackedSkipped,
    treeHash,
    totalBytesRead,
    warnings,
  };
}
