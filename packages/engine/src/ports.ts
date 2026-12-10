/**
 * Engine I/O ports & adapter contract (P2.01, plans/02-architecture.md).
 * All engine logic depends strictly on these interfaces so every I/O seam can be faked and fault-injected.
 */
import type { BrandSpec, FileKind, Occurrence, SurfaceId, TextEdit } from "@rebadge/core";
import type { RegenerateStep } from "@rebadge/presets";

export interface FileStat {
  readonly size: number;
  readonly mode: number;
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly isSymbolicLink: boolean;
}

export interface DirEntry {
  readonly name: string;
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly isSymbolicLink: boolean;
}

export interface FileSystem {
  readonly root: string;
  readonly caseSensitive: boolean;
  exists(relPath: string): Promise<boolean>;
  stat(relPath: string): Promise<FileStat>;
  lstat(relPath: string): Promise<FileStat>;
  readBytes(relPath: string): Promise<Uint8Array>;
  writeBytesAtomic(relPath: string, data: Uint8Array, mode?: number): Promise<void>;
  listDir(relPath: string): Promise<readonly DirEntry[]>;
  mkdirp(relPath: string): Promise<void>;
  rename(fromRelPath: string, toRelPath: string): Promise<void>;
  remove(relPath: string): Promise<void>;
  readlink(relPath: string): Promise<string>;
  chmod(relPath: string, mode: number): Promise<void>;
}

export interface VcsStatus {
  readonly isRepo: boolean;
  readonly head: string | null;
  readonly branch: string | null;
  readonly dirty: boolean;
  readonly modifiedFiles: readonly string[];
}

export interface CommitTrailerInfo {
  readonly sha: string;
  readonly subject: string;
  readonly trailers: Readonly<Record<string, string>>;
}

export interface Vcs {
  isGitRepo(): Promise<boolean>;
  lsFiles(): Promise<readonly string[]>;
  lsUntrackedFiles?(): Promise<readonly string[]>;
  status(): Promise<VcsStatus>;
  remoteUrl(remote?: string): Promise<string | null>;
  mv(fromRelPath: string, toRelPath: string): Promise<void>;
  commit(message: string, trailers?: Readonly<Record<string, string>>): Promise<string>;
  revert(sha: string): Promise<void>;
  worktreeAdd(targetDir: string, ref: string, branch?: string): Promise<void>;
  worktreeRemove(targetDir: string): Promise<void>;
  mergeBase(refA: string, refB: string): Promise<string | null>;
  merge(
    ref: string,
    message?: string,
  ): Promise<{ readonly clean: boolean; readonly conflictFiles: readonly string[] }>;
  diffFiles(refA: string, refB: string): Promise<readonly string[]>;
  revParse(ref: string): Promise<string | null>;
  logWithTrailers(limit?: number): Promise<readonly CommitTrailerInfo[]>;
  listCommitsBetween(
    fromRef: string,
    toRef: string,
  ): Promise<readonly { readonly sha: string; readonly subject: string }[]>;
}

export interface Clock {
  nowIso(): string;
  nowMs(): number;
}

export interface RandomPort {
  hex(bytes: number): string;
}

export interface EnvPort {
  get(key: string): string | undefined;
}

export interface ProcessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

export interface ProcessPort {
  execFile(
    command: string,
    args: readonly string[],
    options?: {
      readonly cwd?: string;
      readonly timeoutMs?: number;
      readonly env?: Readonly<Record<string, string>>;
    },
  ): Promise<ProcessResult>;
}

export type ReporterEvent =
  | { readonly type: "stage:start"; readonly stage: string; readonly detail?: string }
  | {
      readonly type: "stage:end";
      readonly stage: string;
      readonly durationMs: number;
      readonly detail?: string;
    }
  | { readonly type: "warning"; readonly message: string }
  | { readonly type: "info"; readonly message: string };

export interface Reporter {
  emit(event: ReporterEvent): void;
}

export interface AdapterDetection {
  readonly adapterId: string;
  readonly confidence: number;
  readonly evidence: readonly string[];
  readonly suggestedPresets: readonly string[];
}

export interface AdapterFileRole {
  readonly path: string;
  readonly role: string;
  readonly adapterId: string;
}

export interface AdapterEditContext {
  readonly from: BrandSpec;
  readonly to: BrandSpec;
  readonly filePath: string;
  readonly content: string;
  readonly role: string;
  readonly fileKind: FileKind;
}

export interface AdapterStructuredEdit extends TextEdit {
  readonly surface: SurfaceId;
  readonly structuredPath: string;
  readonly matchedText: string;
  readonly action?: "rewrite" | "protect" | "review";
  readonly reason?: string;
}

export interface AdapterCheckResult {
  readonly id: string;
  readonly passed: boolean;
  readonly message: string;
  readonly file?: string;
}

export interface AdapterHook {
  readonly id: string;
  detect(vfs: FileSystem, files: readonly string[]): Promise<AdapterDetection | null>;
  roles(vfs: FileSystem, files: readonly string[]): Promise<readonly AdapterFileRole[]>;
  structuredEdits?(ctx: AdapterEditContext): Promise<readonly AdapterStructuredEdit[]>;
  surfaceHint?(occ: Occurrence, role: string | undefined): SurfaceId | undefined;
  regenerate?(vfs: FileSystem, files: readonly string[]): Promise<readonly RegenerateStep[]>;
  checks?(
    vfs: FileSystem,
    files: readonly string[],
    from: BrandSpec,
    to: BrandSpec,
  ): Promise<readonly AdapterCheckResult[]>;
  advisorySignals?(
    vfs: FileSystem,
    files: readonly string[],
  ): Promise<
    readonly {
      readonly advisoryId: string;
      readonly file: string;
      readonly line: number;
      readonly snippet: string;
    }[]
  >;
}
