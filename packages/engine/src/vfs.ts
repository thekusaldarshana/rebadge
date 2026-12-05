/**
 * Virtual FileSystem implementations: NodeFileSystem, MemoryFileSystem (with fault injection
 * and case-insensitive simulation), and OverlayFileSystem (dry-run copy-on-write) (P2.01, P2.02).
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { RebadgeError } from "@rebadge/core";
import {
  assertRealpathInsideRoot,
  normalizeSafeRelPath,
  resolveWithinRoot,
} from "./path-safety.js";
import type { DirEntry, FileStat, FileSystem } from "./ports.js";

function toUint8Array(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Real Node.js FileSystem confined to `root` with atomic temp-file writes and symlink guards.
 */
export class NodeFileSystem implements FileSystem {
  readonly root: string;
  readonly caseSensitive: boolean;
  private realRootCache: string | null = null;

  constructor(
    root: string,
    caseSensitive = process.platform !== "darwin" && process.platform !== "win32",
  ) {
    this.root = path.resolve(root);
    this.caseSensitive = caseSensitive;
  }

  private async getRealRoot(): Promise<string> {
    if (this.realRootCache === null) {
      this.realRootCache = await fs.realpath(this.root);
    }
    return this.realRootCache;
  }

  private async confinedPath(relPath: string, verifyRealParent = false): Promise<string> {
    const full = resolveWithinRoot(this.root, relPath);
    if (verifyRealParent) {
      const realRoot = await this.getRealRoot();
      let checkTarget = full;
      while (checkTarget !== this.root) {
        try {
          const real = await fs.realpath(checkTarget);
          assertRealpathInsideRoot(realRoot, real);
          break;
        } catch (err) {
          if (err instanceof RebadgeError) throw err;
          checkTarget = path.dirname(checkTarget);
        }
      }
    }
    return full;
  }

  async exists(relPath: string): Promise<boolean> {
    const full = await this.confinedPath(relPath);
    try {
      await fs.lstat(full);
      return true;
    } catch {
      return false;
    }
  }

  async stat(relPath: string): Promise<FileStat> {
    const full = await this.confinedPath(relPath, true);
    const s = await fs.stat(full);
    return {
      size: s.size,
      mode: s.mode,
      isFile: s.isFile(),
      isDirectory: s.isDirectory(),
      isSymbolicLink: s.isSymbolicLink(),
    };
  }

  async lstat(relPath: string): Promise<FileStat> {
    const full = await this.confinedPath(relPath);
    const s = await fs.lstat(full);
    return {
      size: s.size,
      mode: s.mode,
      isFile: s.isFile(),
      isDirectory: s.isDirectory(),
      isSymbolicLink: s.isSymbolicLink(),
    };
  }

  async readBytes(relPath: string): Promise<Uint8Array> {
    const full = await this.confinedPath(relPath, true);
    const lst = await fs.lstat(full);
    if (lst.isSymbolicLink()) {
      const realRoot = await this.getRealRoot();
      const realTarget = await fs.realpath(full);
      assertRealpathInsideRoot(realRoot, realTarget);
    }
    const buf = await fs.readFile(full);
    return toUint8Array(buf);
  }

  async writeBytesAtomic(relPath: string, data: Uint8Array, mode?: number): Promise<void> {
    const full = await this.confinedPath(relPath, true);
    const dir = path.dirname(full);
    await fs.mkdir(dir, { recursive: true });
    const tmpName = `.rebadge-tmp-${crypto.randomBytes(6).toString("hex")}`;
    const tmpPath = path.join(dir, tmpName);
    try {
      await fs.writeFile(tmpPath, data);
      if (mode !== undefined) {
        await fs.chmod(tmpPath, mode);
      }
      await fs.rename(tmpPath, full);
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async listDir(relPath: string): Promise<readonly DirEntry[]> {
    const full = await this.confinedPath(relPath, true);
    const entries = await fs.readdir(full, { withFileTypes: true });
    return entries
      .map((e) => ({
        name: e.name,
        isFile: e.isFile(),
        isDirectory: e.isDirectory(),
        isSymbolicLink: e.isSymbolicLink(),
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async mkdirp(relPath: string): Promise<void> {
    const full = await this.confinedPath(relPath, true);
    await fs.mkdir(full, { recursive: true });
  }

  async rename(fromRelPath: string, toRelPath: string): Promise<void> {
    const fromFull = await this.confinedPath(fromRelPath, true);
    const toFull = await this.confinedPath(toRelPath, true);
    await fs.mkdir(path.dirname(toFull), { recursive: true });
    await fs.rename(fromFull, toFull);
  }

  async remove(relPath: string): Promise<void> {
    const full = await this.confinedPath(relPath);
    await fs.rm(full, { recursive: true, force: true });
  }

  async readlink(relPath: string): Promise<string> {
    const full = await this.confinedPath(relPath);
    return fs.readlink(full);
  }

  async chmod(relPath: string, mode: number): Promise<void> {
    const full = await this.confinedPath(relPath, true);
    await fs.chmod(full, mode);
  }
}

export interface MemoryFileEntry {
  readonly kind: "file";
  data: Uint8Array;
  mode: number;
}

export interface MemorySymlinkEntry {
  readonly kind: "symlink";
  target: string;
  mode: number;
}

export type MemoryEntry = MemoryFileEntry | MemorySymlinkEntry;

export interface FaultInjectionRule {
  readonly op: "write" | "rename" | "read";
  readonly matchPath?: string;
  remainingCalls: number;
  triggered: boolean;
}

/**
 * In-memory FileSystem supporting case-insensitive simulation and fault injection (P2.01, P2.09).
 */
export class MemoryFileSystem implements FileSystem {
  readonly root: string;
  readonly caseSensitive: boolean;
  private readonly entries = new Map<string, MemoryEntry>();
  private readonly canonicalPaths = new Map<string, string>();
  private readonly faults: FaultInjectionRule[] = [];

  constructor(
    initialFiles: Readonly<Record<string, string | Uint8Array>> = {},
    options: { readonly root?: string; readonly caseSensitive?: boolean } = {},
  ) {
    this.root = options.root ?? "/mem-repo";
    this.caseSensitive = options.caseSensitive ?? true;
    const enc = new TextEncoder();
    for (const [rel, val] of Object.entries(initialFiles)) {
      const norm = normalizeSafeRelPath(rel);
      const data = typeof val === "string" ? enc.encode(val) : new Uint8Array(val);
      this.setEntry(norm, { kind: "file", data, mode: 0o100644 });
    }
  }

  private keyOf(normPath: string): string {
    return this.caseSensitive ? normPath : normPath.toLowerCase();
  }

  private setEntry(normPath: string, entry: MemoryEntry): void {
    const key = this.keyOf(normPath);
    this.entries.set(key, entry);
    this.canonicalPaths.set(key, normPath);
  }

  private deleteEntry(normPath: string): void {
    const key = this.keyOf(normPath);
    this.entries.delete(key);
    this.canonicalPaths.delete(key);
  }

  private checkFault(op: "write" | "rename" | "read", normPath: string): void {
    for (const rule of this.faults) {
      if (rule.triggered || rule.op !== op) continue;
      if (rule.matchPath !== undefined && rule.matchPath !== normPath) continue;
      if (rule.remainingCalls > 0) {
        rule.remainingCalls -= 1;
        continue;
      }
      rule.triggered = true;
      throw new Error(`Injected ${op} fault on "${normPath}"`);
    }
  }

  injectFault(
    op: "write" | "rename" | "read",
    options: { matchPath?: string; afterCalls?: number } = {},
  ): void {
    this.faults.push({
      op,
      ...(options.matchPath !== undefined
        ? { matchPath: normalizeSafeRelPath(options.matchPath) }
        : {}),
      remainingCalls: options.afterCalls ?? 0,
      triggered: false,
    });
  }

  addSymlink(relPath: string, target: string): void {
    const norm = normalizeSafeRelPath(relPath);
    this.setEntry(norm, { kind: "symlink", target, mode: 0o120777 });
  }

  setMode(relPath: string, mode: number): void {
    const norm = normalizeSafeRelPath(relPath);
    const entry = this.entries.get(this.keyOf(norm));
    if (entry) entry.mode = mode;
  }

  snapshot(): Map<
    string,
    {
      readonly kind: string;
      readonly bytes?: Uint8Array;
      readonly target?: string;
      readonly mode: number;
    }
  > {
    const out = new Map<
      string,
      {
        readonly kind: string;
        readonly bytes?: Uint8Array;
        readonly target?: string;
        readonly mode: number;
      }
    >();
    for (const [k, entry] of this.entries.entries()) {
      const actualPath = this.canonicalPaths.get(k) ?? k;
      if (entry.kind === "file") {
        out.set(actualPath, { kind: "file", bytes: new Uint8Array(entry.data), mode: entry.mode });
      } else {
        out.set(actualPath, { kind: "symlink", target: entry.target, mode: entry.mode });
      }
    }
    return out;
  }

  allFilePaths(): string[] {
    return [...this.canonicalPaths.values()].sort();
  }

  private isDirectoryPath(normPath: string): boolean {
    if (normPath === "") return true;
    const prefix = `${this.keyOf(normPath)}/`;
    for (const k of this.entries.keys()) {
      if (k.startsWith(prefix)) return true;
    }
    return false;
  }

  async exists(relPath: string): Promise<boolean> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    if (norm === "") return true;
    return this.entries.has(this.keyOf(norm)) || this.isDirectoryPath(norm);
  }

  async stat(relPath: string): Promise<FileStat> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    if (norm === "" || this.isDirectoryPath(norm)) {
      return { size: 0, mode: 0o040755, isFile: false, isDirectory: true, isSymbolicLink: false };
    }
    const entry = this.entries.get(this.keyOf(norm));
    if (!entry) throw new Error(`ENOENT: ${relPath}`);
    if (entry.kind === "symlink") {
      // Check symlink target stays confined
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(norm), entry.target),
      );
      normalizeSafeRelPath(resolved);
      const targetEntry = this.entries.get(this.keyOf(resolved));
      if (!targetEntry || targetEntry.kind !== "file") {
        throw new Error(`ENOENT symlink target: ${entry.target}`);
      }
      return {
        size: targetEntry.data.length,
        mode: targetEntry.mode,
        isFile: true,
        isDirectory: false,
        isSymbolicLink: false,
      };
    }
    return {
      size: entry.data.length,
      mode: entry.mode,
      isFile: true,
      isDirectory: false,
      isSymbolicLink: false,
    };
  }

  async lstat(relPath: string): Promise<FileStat> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    if (norm === "" || this.isDirectoryPath(norm)) {
      return { size: 0, mode: 0o040755, isFile: false, isDirectory: true, isSymbolicLink: false };
    }
    const entry = this.entries.get(this.keyOf(norm));
    if (!entry) throw new Error(`ENOENT: ${relPath}`);
    if (entry.kind === "symlink") {
      return {
        size: entry.target.length,
        mode: entry.mode,
        isFile: false,
        isDirectory: false,
        isSymbolicLink: true,
      };
    }
    return {
      size: entry.data.length,
      mode: entry.mode,
      isFile: true,
      isDirectory: false,
      isSymbolicLink: false,
    };
  }

  async readBytes(relPath: string): Promise<Uint8Array> {
    const norm = normalizeSafeRelPath(relPath);
    this.checkFault("read", norm);
    const entry = this.entries.get(this.keyOf(norm));
    if (!entry) throw new Error(`ENOENT: ${relPath}`);
    if (entry.kind === "symlink") {
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(norm), entry.target),
      );
      normalizeSafeRelPath(resolved);
      const targetEntry = this.entries.get(this.keyOf(resolved));
      if (!targetEntry || targetEntry.kind !== "file") throw new Error(`ENOENT: ${entry.target}`);
      return new Uint8Array(targetEntry.data);
    }
    return new Uint8Array(entry.data);
  }

  async writeBytesAtomic(relPath: string, data: Uint8Array, mode?: number): Promise<void> {
    const norm = normalizeSafeRelPath(relPath);
    this.checkFault("write", norm);
    const existing = this.entries.get(this.keyOf(norm));
    const effectiveMode = mode ?? existing?.mode ?? 0o100644;
    this.setEntry(norm, { kind: "file", data: new Uint8Array(data), mode: effectiveMode });
  }

  async listDir(relPath: string): Promise<readonly DirEntry[]> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    const prefix = norm === "" ? "" : `${norm}/`;
    const seen = new Map<string, DirEntry>();

    for (const [key, entry] of this.entries.entries()) {
      const actual = this.canonicalPaths.get(key) ?? key;
      const matchesPrefix = this.caseSensitive
        ? actual.startsWith(prefix)
        : actual.toLowerCase().startsWith(prefix.toLowerCase());
      if (!matchesPrefix) continue;
      const rest = actual.slice(prefix.length);
      if (rest.length === 0) continue;
      const slash = rest.indexOf("/");
      if (slash === -1) {
        seen.set(rest, {
          name: rest,
          isFile: entry.kind === "file",
          isDirectory: false,
          isSymbolicLink: entry.kind === "symlink",
        });
      } else {
        const dirName = rest.slice(0, slash);
        if (!seen.has(dirName)) {
          seen.set(dirName, {
            name: dirName,
            isFile: false,
            isDirectory: true,
            isSymbolicLink: false,
          });
        }
      }
    }

    return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async mkdirp(relPath: string): Promise<void> {
    normalizeSafeRelPath(relPath);
  }

  async rename(fromRelPath: string, toRelPath: string): Promise<void> {
    const fromNorm = normalizeSafeRelPath(fromRelPath);
    const toNorm = normalizeSafeRelPath(toRelPath);
    this.checkFault("rename", fromNorm);

    const fromKey = this.keyOf(fromNorm);
    const toKey = this.keyOf(toNorm);

    // Simulate case-insensitive FS error on direct case-only rename without temp hop
    if (!this.caseSensitive && fromKey === toKey && fromNorm !== toNorm) {
      throw new Error(
        `EEXIST: direct case-only rename "${fromNorm}" -> "${toNorm}" fails on case-insensitive FS`,
      );
    }

    // Single file or symlink rename
    const direct = this.entries.get(fromKey);
    if (direct) {
      this.deleteEntry(fromNorm);
      this.setEntry(toNorm, direct);
      return;
    }

    // Directory rename: move all children with matching prefix
    const prefix = `${fromKey}/`;
    const toMove: { oldPath: string; newPath: string; entry: MemoryEntry }[] = [];
    for (const [k, entry] of this.entries.entries()) {
      if (k.startsWith(prefix)) {
        const oldPath = this.canonicalPaths.get(k) ?? k;
        const suffix = oldPath.slice(fromNorm.length);
        toMove.push({ oldPath, newPath: `${toNorm}${suffix}`, entry });
      }
    }
    if (toMove.length === 0) {
      throw new Error(`ENOENT: cannot rename missing path "${fromRelPath}"`);
    }
    for (const item of toMove) this.deleteEntry(item.oldPath);
    for (const item of toMove) this.setEntry(item.newPath, item.entry);
  }

  async remove(relPath: string): Promise<void> {
    const norm = normalizeSafeRelPath(relPath);
    this.deleteEntry(norm);
    const prefix = `${this.keyOf(norm)}/`;
    const toDelete: string[] = [];
    for (const k of this.entries.keys()) {
      if (k.startsWith(prefix)) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      this.entries.delete(k);
      this.canonicalPaths.delete(k);
    }
  }

  async readlink(relPath: string): Promise<string> {
    const norm = normalizeSafeRelPath(relPath);
    const entry = this.entries.get(this.keyOf(norm));
    if (!entry || entry.kind !== "symlink") throw new Error(`EINVAL: not a symlink "${relPath}"`);
    return entry.target;
  }

  async chmod(relPath: string, mode: number): Promise<void> {
    const norm = normalizeSafeRelPath(relPath);
    const entry = this.entries.get(this.keyOf(norm));
    if (!entry) throw new Error(`ENOENT: ${relPath}`);
    entry.mode = mode;
  }
}

/**
 * Copy-on-write OverlayFileSystem over any base FileSystem for zero-mutation dry runs.
 */
export class OverlayFileSystem implements FileSystem {
  readonly root: string;
  readonly caseSensitive: boolean;
  private readonly base: FileSystem;
  private readonly writes = new Map<string, { data: Uint8Array; mode: number }>();
  private readonly deleted = new Set<string>();

  constructor(base: FileSystem) {
    this.base = base;
    this.root = base.root;
    this.caseSensitive = base.caseSensitive;
  }

  async exists(relPath: string): Promise<boolean> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    if (this.deleted.has(norm)) return false;
    if (this.writes.has(norm)) return true;
    return this.base.exists(norm);
  }

  async stat(relPath: string): Promise<FileStat> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    if (this.deleted.has(norm)) throw new Error(`ENOENT: ${relPath}`);
    const w = this.writes.get(norm);
    if (w)
      return {
        size: w.data.length,
        mode: w.mode,
        isFile: true,
        isDirectory: false,
        isSymbolicLink: false,
      };
    return this.base.stat(norm);
  }

  async lstat(relPath: string): Promise<FileStat> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    if (this.deleted.has(norm)) throw new Error(`ENOENT: ${relPath}`);
    const w = this.writes.get(norm);
    if (w)
      return {
        size: w.data.length,
        mode: w.mode,
        isFile: true,
        isDirectory: false,
        isSymbolicLink: false,
      };
    return this.base.lstat(norm);
  }

  async readBytes(relPath: string): Promise<Uint8Array> {
    const norm = normalizeSafeRelPath(relPath);
    if (this.deleted.has(norm)) throw new Error(`ENOENT: ${relPath}`);
    const w = this.writes.get(norm);
    if (w) return new Uint8Array(w.data);
    return this.base.readBytes(norm);
  }

  async writeBytesAtomic(relPath: string, data: Uint8Array, mode = 0o100644): Promise<void> {
    const norm = normalizeSafeRelPath(relPath);
    this.deleted.delete(norm);
    this.writes.set(norm, { data: new Uint8Array(data), mode });
  }

  async listDir(relPath: string): Promise<readonly DirEntry[]> {
    const norm = relPath === "" || relPath === "." ? "" : normalizeSafeRelPath(relPath);
    const map = new Map<string, DirEntry>();
    if (await this.base.exists(norm)) {
      for (const e of await this.base.listDir(norm)) {
        const childPath = norm === "" ? e.name : `${norm}/${e.name}`;
        if (!this.deleted.has(childPath)) map.set(e.name, e);
      }
    }
    const prefix = norm === "" ? "" : `${norm}/`;
    for (const writtenPath of this.writes.keys()) {
      if (!writtenPath.startsWith(prefix)) continue;
      const rest = writtenPath.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) {
        map.set(rest, { name: rest, isFile: true, isDirectory: false, isSymbolicLink: false });
      } else {
        const dir = rest.slice(0, slash);
        if (!map.has(dir))
          map.set(dir, { name: dir, isFile: false, isDirectory: true, isSymbolicLink: false });
      }
    }
    return [...map.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async mkdirp(relPath: string): Promise<void> {
    normalizeSafeRelPath(relPath);
  }

  async rename(fromRelPath: string, toRelPath: string): Promise<void> {
    const fromNorm = normalizeSafeRelPath(fromRelPath);
    const toNorm = normalizeSafeRelPath(toRelPath);
    const data = await this.readBytes(fromNorm);
    const st = await this.stat(fromNorm);
    await this.writeBytesAtomic(toNorm, data, st.mode);
    await this.remove(fromNorm);
  }

  async remove(relPath: string): Promise<void> {
    const norm = normalizeSafeRelPath(relPath);
    this.writes.delete(norm);
    this.deleted.add(norm);
  }

  async readlink(relPath: string): Promise<string> {
    return this.base.readlink(relPath);
  }

  async chmod(relPath: string, mode: number): Promise<void> {
    const norm = normalizeSafeRelPath(relPath);
    const existing = this.writes.get(norm);
    if (existing) {
      existing.mode = mode;
    } else {
      const data = await this.readBytes(norm);
      this.writes.set(norm, { data, mode });
    }
  }
}
