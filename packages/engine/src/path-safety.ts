/**
 * Safe VFS path handling: root confinement, traversal rejection, Windows reserved names,
 * symlink escape prevention, and POSIX normalization (P2.02, plans/12-engineering-standards.md).
 */
import path from "node:path";
import { RebadgeError } from "@rebadge/core";

const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const MAX_SAFE_PATH_LEN = 4096;

/**
 * Normalize and validate a repo-relative path. Throws `E_PATH_ESCAPE` on unsafe input.
 */
export function normalizeSafeRelPath(relPath: string): string {
  if (relPath.includes("\0")) {
    throw new RebadgeError({
      code: "E_PATH_ESCAPE",
      message: "Path contains a NUL byte.",
      remediation: "Remove hostile NUL characters from repository paths.",
    });
  }
  if (relPath.length > MAX_SAFE_PATH_LEN) {
    throw new RebadgeError({
      code: "E_PATH_ESCAPE",
      message: `Path exceeds safe maximum length (${MAX_SAFE_PATH_LEN}).`,
      remediation: "Shorten nested directory paths.",
    });
  }

  const slash = relPath.replaceAll("\\", "/");
  if (slash.startsWith("/") || /^[a-zA-Z]:/.test(slash)) {
    throw new RebadgeError({
      code: "E_PATH_ESCAPE",
      message: `Absolute path "${relPath}" is not permitted inside a repo-confined VFS.`,
      remediation: "Use repository-relative paths only.",
    });
  }

  const rawSegs = slash.split("/");
  const cleanSegs: string[] = [];

  for (const seg of rawSegs) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      throw new RebadgeError({
        code: "E_PATH_ESCAPE",
        message: `Path traversal segment ".." rejected in "${relPath}".`,
        remediation: "Keep all operations confined within the repository root.",
      });
    }
    if (WINDOWS_RESERVED_RE.test(seg)) {
      throw new RebadgeError({
        code: "E_PATH_ESCAPE",
        message: `Windows-reserved filename "${seg}" rejected in "${relPath}".`,
        remediation: "Rename reserved device filenames for cross-platform safety.",
      });
    }
    cleanSegs.push(seg);
  }

  return cleanSegs.join("/");
}

/**
 * Resolve a repo-relative path against an absolute root directory, guaranteeing confinement.
 */
export function resolveWithinRoot(rootDir: string, relPath: string): string {
  const normRel = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
  const resolvedRoot = path.resolve(rootDir);
  const full = normRel === "" ? resolvedRoot : path.resolve(resolvedRoot, normRel);

  const relCheck = path.relative(resolvedRoot, full);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    throw new RebadgeError({
      code: "E_PATH_ESCAPE",
      message: `Resolved path "${full}" escapes repository root "${resolvedRoot}".`,
      remediation: "Ensure paths stay within the repository root.",
    });
  }
  return full;
}

/**
 * Verify a realpath target remains inside the resolved repository root.
 */
export function assertRealpathInsideRoot(realRoot: string, realTarget: string): void {
  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new RebadgeError({
      code: "E_PATH_ESCAPE",
      message: `Symlink target "${realTarget}" escapes repository root "${realRoot}".`,
      remediation: "Symlinks pointing outside the repository are never followed.",
    });
  }
}
