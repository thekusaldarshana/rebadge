/**
 * Concrete & fake implementations for Vcs, Process, Clock, Random, Env, and Reporter ports (P2.01).
 * Security invariant: `execFile` is called with argument arrays only — NEVER a shell.
 */
import crypto from "node:crypto";
import { execFile as nodeExecFile } from "node:child_process";
import type {
  Clock,
  CommitTrailerInfo,
  EnvPort,
  ProcessPort,
  ProcessResult,
  RandomPort,
  Reporter,
  ReporterEvent,
  Vcs,
  VcsStatus,
} from "./ports.js";

/**
 * Safe subprocess runner via `node:child_process.execFile` (never invokes a shell).
 */
export class NodeProcessPort implements ProcessPort {
  async execFile(
    command: string,
    args: readonly string[],
    options: {
      readonly cwd?: string;
      readonly timeoutMs?: number;
      readonly env?: Readonly<Record<string, string>>;
    } = {},
  ): Promise<ProcessResult> {
    const started = Date.now();
    return new Promise((resolve) => {
      nodeExecFile(
        command,
        [...args],
        {
          cwd: options.cwd,
          timeout: options.timeoutMs ?? 60_000,
          maxBuffer: 16 * 1024 * 1024,
          env: options.env ? { ...process.env, ...options.env } : process.env,
          windowsHide: true,
        },
        (error, stdout, stderr) => {
          const durationMs = Date.now() - started;
          if (!error) {
            resolve({
              exitCode: 0,
              stdout: String(stdout),
              stderr: String(stderr),
              timedOut: false,
              durationMs,
            });
            return;
          }
          const code = typeof error.code === "number" ? error.code : 1;
          const timedOut = Boolean(error.killed && error.signal === "SIGTERM");
          resolve({
            exitCode: code,
            stdout: String(stdout),
            stderr: String(stderr || error.message),
            timedOut,
            durationMs,
          });
        },
      );
    });
  }
}

/**
 * Real Git VCS adapter built on top of ProcessPort (always argument arrays, zero shell).
 */
export class GitVcs implements Vcs {
  private readonly cwd: string;
  private readonly proc: ProcessPort;

  constructor(cwd: string, proc: ProcessPort = new NodeProcessPort()) {
    this.cwd = cwd;
    this.proc = proc;
  }

  private async git(args: readonly string[]): Promise<ProcessResult> {
    return this.proc.execFile("git", args, { cwd: this.cwd });
  }

  async isGitRepo(): Promise<boolean> {
    const res = await this.git(["rev-parse", "--is-inside-work-tree"]);
    return res.exitCode === 0 && res.stdout.trim() === "true";
  }

  async lsFiles(): Promise<readonly string[]> {
    const res = await this.git(["ls-files", "-z"]);
    if (res.exitCode !== 0) return [];
    return res.stdout
      .split("\0")
      .filter((s) => s.length > 0)
      .sort();
  }

  async lsUntrackedFiles(): Promise<readonly string[]> {
    const res = await this.git(["ls-files", "--others", "--exclude-standard", "-z"]);
    if (res.exitCode !== 0) return [];
    return res.stdout
      .split("\0")
      .filter((s) => s.length > 0)
      .sort();
  }

  async status(): Promise<VcsStatus> {
    const isRepo = await this.isGitRepo();
    if (!isRepo) {
      return { isRepo: false, head: null, branch: null, dirty: false, modifiedFiles: [] };
    }
    const headRes = await this.git(["rev-parse", "HEAD"]);
    const head = headRes.exitCode === 0 ? headRes.stdout.trim() : null;
    const branchRes = await this.git(["rev-parse", "--abbrev-ref", "HEAD"]);
    const branch = branchRes.exitCode === 0 ? branchRes.stdout.trim() : null;
    const stRes = await this.git(["status", "--porcelain=v1", "-z"]);
    const entries = stRes.stdout.split("\0").filter((s) => s.length > 0);
    const modifiedFiles = entries.map((e) => e.slice(3));
    return {
      isRepo: true,
      head,
      branch,
      dirty: entries.length > 0,
      modifiedFiles,
    };
  }

  async remoteUrl(remote = "origin"): Promise<string | null> {
    const res = await this.git(["remote", "get-url", remote]);
    if (res.exitCode !== 0) return null;
    return res.stdout.trim() || null;
  }

  async mv(fromRelPath: string, toRelPath: string): Promise<void> {
    const res = await this.git(["mv", "--", fromRelPath, toRelPath]);
    if (res.exitCode !== 0) {
      throw new Error(`git mv failed (${fromRelPath} -> ${toRelPath}): ${res.stderr.trim()}`);
    }
  }

  async commit(message: string, trailers?: Readonly<Record<string, string>>): Promise<string> {
    const addRes = await this.git(["add", "-A"]);
    if (addRes.exitCode !== 0) {
      throw new Error(`git add failed: ${addRes.stderr.trim()}`);
    }
    let fullMessage = message;
    if (trailers && Object.keys(trailers).length > 0) {
      const lines = Object.entries(trailers).map(([k, v]) => `${k}: ${v}`);
      fullMessage = `${message}\n\n${lines.join("\n")}`;
    }
    const res = await this.git(["commit", "-m", fullMessage]);
    if (res.exitCode !== 0) {
      throw new Error(`git commit failed: ${res.stderr.trim()}`);
    }
    const shaRes = await this.git(["rev-parse", "HEAD"]);
    return shaRes.stdout.trim();
  }

  async revert(sha: string): Promise<void> {
    const res = await this.git(["revert", "--no-edit", sha]);
    if (res.exitCode !== 0) {
      throw new Error(`git revert failed: ${res.stderr.trim()}`);
    }
  }

  async worktreeAdd(targetDir: string, ref: string, branch?: string): Promise<void> {
    const args = branch
      ? ["worktree", "add", "-B", branch, targetDir, ref]
      : ["worktree", "add", "--detach", targetDir, ref];
    const res = await this.git(args);
    if (res.exitCode !== 0) {
      throw new Error(`git worktree add failed: ${res.stderr.trim()}`);
    }
  }

  async worktreeRemove(targetDir: string): Promise<void> {
    await this.git(["worktree", "remove", "--force", targetDir]);
  }

  async mergeBase(refA: string, refB: string): Promise<string | null> {
    const res = await this.git(["merge-base", refA, refB]);
    if (res.exitCode !== 0) return null;
    return res.stdout.trim() || null;
  }

  async merge(
    ref: string,
    message?: string,
  ): Promise<{ readonly clean: boolean; readonly conflictFiles: readonly string[] }> {
    const args = ["merge", "--no-edit"];
    if (message) args.push("-m", message);
    args.push(ref);
    const res = await this.git(args);
    if (res.exitCode === 0) {
      return { clean: true, conflictFiles: [] };
    }
    const confRes = await this.git(["diff", "--name-only", "--diff-filter=U"]);
    const conflictFiles = confRes.stdout.split(/\r?\n/).filter(Boolean).sort();
    return { clean: false, conflictFiles };
  }

  async diffFiles(refA: string, refB: string): Promise<readonly string[]> {
    const res = await this.git(["diff", "--name-only", refA, refB]);
    if (res.exitCode !== 0) return [];
    return res.stdout.split(/\r?\n/).filter(Boolean).sort();
  }

  async revParse(ref: string): Promise<string | null> {
    const res = await this.git(["rev-parse", "--verify", ref]);
    if (res.exitCode !== 0) return null;
    return res.stdout.trim() || null;
  }

  async logWithTrailers(limit = 50): Promise<readonly CommitTrailerInfo[]> {
    const res = await this.git(["log", `-n`, String(limit), "--format=%H%x1f%s%x1f%B%x1e"]);
    if (res.exitCode !== 0) return [];
    const records = res.stdout.split("\x1e").filter((r) => r.trim().length > 0);
    return records.map((rec) => {
      const [sha = "", subject = "", body = ""] = rec.trim().split("\x1f");
      const trailers: Record<string, string> = {};
      for (const line of body.split(/\r?\n/)) {
        const m = /^([A-Za-z][A-Za-z0-9-]+):\s*(.+)$/.exec(line.trim());
        if (m && m[1] && m[2]) {
          trailers[m[1]] = m[2].trim();
        }
      }
      return { sha, subject, trailers };
    });
  }

  async listCommitsBetween(
    fromRef: string,
    toRef: string,
  ): Promise<readonly { readonly sha: string; readonly subject: string }[]> {
    const res = await this.git(["log", "--format=%H%x1f%s", `${fromRef}..${toRef}`]);
    if (res.exitCode !== 0) return [];
    return res.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [sha = "", subject = ""] = line.split("\x1f");
        return { sha, subject };
      });
  }
}

/**
 * In-memory fake VCS for deterministic unit testing without spawning git.
 */
export class FakeVcs implements Vcs {
  isRepo: boolean;
  head: string | null;
  branch: string | null;
  dirty: boolean;
  trackedFiles: string[];
  untrackedFiles: string[];
  remote: string | null;
  readonly commits: CommitTrailerInfo[] = [];

  constructor(
    options: {
      isRepo?: boolean;
      head?: string | null;
      branch?: string | null;
      dirty?: boolean;
      trackedFiles?: string[];
      untrackedFiles?: string[];
      remote?: string | null;
    } = {},
  ) {
    this.isRepo = options.isRepo ?? false;
    this.head = options.head ?? null;
    this.branch = options.branch ?? "main";
    this.dirty = options.dirty ?? false;
    this.trackedFiles = options.trackedFiles ?? [];
    this.untrackedFiles = options.untrackedFiles ?? [];
    this.remote = options.remote ?? null;
  }

  async isGitRepo(): Promise<boolean> {
    return this.isRepo;
  }

  async lsFiles(): Promise<readonly string[]> {
    return [...this.trackedFiles].sort();
  }

  async lsUntrackedFiles(): Promise<readonly string[]> {
    return [...this.untrackedFiles].sort();
  }

  async status(): Promise<VcsStatus> {
    return {
      isRepo: this.isRepo,
      head: this.head,
      branch: this.branch,
      dirty: this.dirty,
      modifiedFiles: [],
    };
  }

  async remoteUrl(): Promise<string | null> {
    return this.remote;
  }

  async mv(fromRelPath: string, toRelPath: string): Promise<void> {
    this.trackedFiles = this.trackedFiles.map((f) => (f === fromRelPath ? toRelPath : f));
  }

  async commit(message: string, trailers: Readonly<Record<string, string>> = {}): Promise<string> {
    const sha = crypto.createHash("sha1").update(`${message}:${this.commits.length}`).digest("hex");
    this.head = sha;
    this.commits.unshift({ sha, subject: message.split("\n")[0] ?? message, trailers });
    return sha;
  }

  async revert(): Promise<void> {
    // No-op in fake
  }

  async worktreeAdd(): Promise<void> {
    // No-op in fake
  }

  async worktreeRemove(): Promise<void> {
    // No-op in fake
  }

  async mergeBase(): Promise<string | null> {
    return this.head;
  }

  async merge(): Promise<{ readonly clean: boolean; readonly conflictFiles: readonly string[] }> {
    return { clean: true, conflictFiles: [] };
  }

  async diffFiles(): Promise<readonly string[]> {
    return [];
  }

  async revParse(ref: string): Promise<string | null> {
    return ref === "HEAD" ? this.head : null;
  }

  async logWithTrailers(): Promise<readonly CommitTrailerInfo[]> {
    return [...this.commits];
  }

  async listCommitsBetween(): Promise<
    readonly { readonly sha: string; readonly subject: string }[]
  > {
    return [];
  }
}

export class RealClock implements Clock {
  nowIso(): string {
    return new Date().toISOString();
  }
  nowMs(): number {
    return Date.now();
  }
}

export class FixedClock implements Clock {
  private readonly iso: string;
  private readonly ms: number;
  constructor(iso = "2026-12-05T00:00:00.000Z") {
    this.iso = iso;
    this.ms = Date.parse(iso);
  }
  nowIso(): string {
    return this.iso;
  }
  nowMs(): number {
    return this.ms;
  }
}

export class NodeRandomPort implements RandomPort {
  hex(bytes: number): string {
    return crypto.randomBytes(bytes).toString("hex");
  }
}

export class NodeEnvPort implements EnvPort {
  get(key: string): string | undefined {
    return process.env[key];
  }
}

export class NullReporter implements Reporter {
  emit(): void {
    // Intentionally silent
  }
}

export class BufferReporter implements Reporter {
  readonly events: ReporterEvent[] = [];
  emit(event: ReporterEvent): void {
    this.events.push(event);
  }
}
