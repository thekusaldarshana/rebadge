/**
 * Upstream Sync Workflow & New-Identifier Radar (Phase 6: P6.01–P6.08, plans/08-upstream-sync.md).
 *
 * Strategy: transform the upstream snapshot first in an isolated throwaway worktree
 * with deterministic rebrand + commit trailers (`Rebadge-Upstream`, `Rebadge-Config`, `Rebadge-Plan`),
 * then merge into the current fork branch so git only sees real fork-vs-upstream diffs.
 * Never auto-resolves conflicts; never pushes.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RebadgeError, type Cluster } from "@rebadge/core";
import { applyPlan } from "./apply.js";
import { DEFAULT_CONFIG_PATH, DEFAULT_DECISIONS_PATH, loadResolvedConfig } from "./config.js";
import { buildPlan } from "./plan.js";
import type { AdapterHook, Clock, FileSystem, ProcessPort, Reporter, Vcs } from "./ports.js";
import { GitVcs, NodeProcessPort, NullReporter, RealClock } from "./vcs.js";
import { NodeFileSystem } from "./vfs.js";

export const SYNC_STATE_PATH = ".rebadge/sync-state.json";
export const DEFAULT_SNAPSHOT_BRANCH = "rebadge/upstream-snapshot";

export interface SyncState {
  readonly schemaVersion: "1";
  readonly upstreamRef: string;
  readonly snapshotBranch: string;
  readonly lastUpstreamSha: string | null;
  readonly lastSnapshotSha: string | null;
  readonly lastConfigHash: string | null;
  readonly updatedAt: string;
  readonly source: "state-file" | "git-trailers" | "none";
}

export interface SyncCommonOptions {
  readonly cwd: string;
  readonly vfs: FileSystem;
  readonly vcs: Vcs;
  readonly proc?: ProcessPort;
  readonly adapters?: readonly AdapterHook[];
  readonly reporter?: Reporter;
  readonly clock?: Clock;
  readonly configPath?: string;
  readonly upstreamRef?: string;
  readonly snapshotBranch?: string;
}

export interface SyncStatusResult {
  readonly state: SyncState;
  readonly currentUpstreamSha: string | null;
  readonly commitsBehind: readonly { readonly sha: string; readonly subject: string }[];
  readonly forcePushed: boolean;
  readonly configDrift: boolean;
  readonly currentConfigHash: string;
  readonly recoveredFromTrailers: boolean;
}

export interface RadarItem {
  readonly clusterId: string;
  readonly surface: string;
  readonly action: string;
  readonly count: number;
  readonly sampleFile: string;
  readonly sampleSnippet: string;
  readonly priority: "high" | "medium" | "low";
  readonly reason: string;
}

export interface SyncRadarResult {
  readonly upstreamRef: string;
  readonly targetUpstreamSha: string;
  readonly newFiles: readonly string[];
  readonly items: readonly RadarItem[];
  readonly newAdvisoryIds: readonly string[];
  readonly staleDecisionCount: number;
}

export interface ConflictHotspot {
  readonly file: string;
  readonly kind: "fork-overlap" | "brand-related" | "real-conflict";
  readonly hint: string;
}

export interface SyncRunOptions extends SyncCommonOptions {
  readonly snapshotOnly?: boolean;
  readonly allowDirty?: boolean;
  readonly allowOpenReview?: boolean;
}

export interface SyncRunResult {
  readonly upstreamRef: string;
  readonly targetUpstreamSha: string;
  readonly snapshotSha: string;
  readonly rebaselineSha?: string;
  readonly merged: boolean;
  readonly cleanMerge: boolean;
  readonly conflictFiles: readonly string[];
  readonly conflictHotspots: readonly ConflictHotspot[];
  readonly forkOverlapFiles: readonly string[];
  readonly radar: SyncRadarResult;
  readonly state: SyncState;
}

const RADAR_HIGH_SURFACES = new Set([
  "telemetry-key",
  "oauth-client",
  "ci-secret",
  "bundle-id",
  "url-scheme",
  "update-feed",
  "runtime-state-path",
]);

const RADAR_MEDIUM_SURFACES = new Set([
  "url-external",
  "domain",
  "email",
  "storage-key",
  "env-var",
]);

async function writeSyncState(vfs: FileSystem, state: SyncState): Promise<void> {
  const payload: Omit<SyncState, "source"> = {
    schemaVersion: "1",
    upstreamRef: state.upstreamRef,
    snapshotBranch: state.snapshotBranch,
    lastUpstreamSha: state.lastUpstreamSha,
    lastSnapshotSha: state.lastSnapshotSha,
    lastConfigHash: state.lastConfigHash,
    updatedAt: state.updatedAt,
  };
  await vfs.writeBytesAtomic(
    SYNC_STATE_PATH,
    new TextEncoder().encode(`${JSON.stringify(payload, null, 2)}\n`),
  );
}

/**
 * Load sync state from `.rebadge/sync-state.json`, or reconstruct it purely from git commit
 * trailers (`Rebadge-Upstream`, `Rebadge-Config`) if the state file was deleted (P6.01).
 */
export async function recoverSyncState(
  vfs: FileSystem,
  vcs: Vcs,
  defaults: {
    readonly cwd?: string;
    readonly proc?: ProcessPort;
    readonly upstreamRef?: string;
    readonly snapshotBranch?: string;
  } = {},
): Promise<SyncState> {
  const snapshotBranch = defaults.snapshotBranch ?? DEFAULT_SNAPSHOT_BRANCH;
  if (await vfs.exists(SYNC_STATE_PATH)) {
    try {
      const raw = new TextDecoder().decode(await vfs.readBytes(SYNC_STATE_PATH));
      const parsed = JSON.parse(raw) as Partial<SyncState>;
      return {
        schemaVersion: "1",
        upstreamRef: defaults.upstreamRef ?? parsed.upstreamRef ?? "upstream/main",
        snapshotBranch: defaults.snapshotBranch ?? parsed.snapshotBranch ?? DEFAULT_SNAPSHOT_BRANCH,
        lastUpstreamSha: parsed.lastUpstreamSha ?? null,
        lastSnapshotSha: parsed.lastSnapshotSha ?? null,
        lastConfigHash: parsed.lastConfigHash ?? null,
        updatedAt: parsed.updatedAt ?? "",
        source: "state-file",
      };
    } catch {
      // Fall through to git trailer recovery
    }
  }

  // Reconstruct from git history trailers (checking HEAD first, then snapshotBranch)
  const commits = await vcs.logWithTrailers(200);
  for (const c of commits) {
    const upstreamSha = c.trailers["Rebadge-Upstream"];
    if (upstreamSha) {
      return {
        schemaVersion: "1",
        upstreamRef: defaults.upstreamRef ?? c.trailers["Rebadge-Upstream-Ref"] ?? "upstream/main",
        snapshotBranch,
        lastUpstreamSha: upstreamSha,
        lastSnapshotSha: c.sha,
        lastConfigHash: c.trailers["Rebadge-Config"] ?? null,
        updatedAt: "",
        source: "git-trailers",
      };
    }
  }

  if (defaults.cwd) {
    const proc = defaults.proc ?? new NodeProcessPort();
    const res = await proc.execFile(
      "git",
      ["log", "-n", "50", "--format=%H%x1f%s%x1f%B%x1e", snapshotBranch],
      { cwd: defaults.cwd },
    );
    if (res.exitCode === 0) {
      for (const rec of res.stdout.split("\x1e").filter((r) => r.trim().length > 0)) {
        const [sha = "", , body = ""] = rec.trim().split("\x1f");
        const trailers: Record<string, string> = {};
        for (const line of body.split(/\r?\n/)) {
          const m = /^([A-Za-z][A-Za-z0-9-]+):\s*(.+)$/.exec(line.trim());
          if (m?.[1] && m[2]) trailers[m[1]] = m[2].trim();
        }
        const upstreamSha = trailers["Rebadge-Upstream"];
        if (upstreamSha) {
          return {
            schemaVersion: "1",
            upstreamRef:
              defaults.upstreamRef ?? trailers["Rebadge-Upstream-Ref"] ?? "upstream/main",
            snapshotBranch,
            lastUpstreamSha: upstreamSha,
            lastSnapshotSha: sha,
            lastConfigHash: trailers["Rebadge-Config"] ?? null,
            updatedAt: "",
            source: "git-trailers",
          };
        }
      }
    }
  }

  return {
    schemaVersion: "1",
    upstreamRef: defaults.upstreamRef ?? "upstream/main",
    snapshotBranch,
    lastUpstreamSha: null,
    lastSnapshotSha: null,
    lastConfigHash: null,
    updatedAt: "",
    source: "none",
  };
}

/**
 * Copy config & decisions files from main repo into throwaway worktree without committing them,
 * or read them in-memory and pass via `buildPlan`.
 */
async function readOptionalFileBytes(vfs: FileSystem, relPath: string): Promise<Uint8Array | null> {
  if (!(await vfs.exists(relPath))) return null;
  return vfs.readBytes(relPath);
}

/**
 * Build a rebranded snapshot commit on `snapshotBranch` inside an isolated throwaway worktree,
 * always cleaning up the worktree in `finally` (P6.03).
 */
async function buildSnapshotCommit(params: {
  readonly cwd: string;
  readonly mainVfs: FileSystem;
  readonly vcs: Vcs;
  readonly proc: ProcessPort;
  readonly adapters: readonly AdapterHook[];
  readonly reporter: Reporter;
  readonly configPath: string;
  readonly targetUpstreamSha: string;
  readonly upstreamRef: string;
  readonly snapshotBranch: string;
  readonly parentSnapshotSha: string | null;
  readonly commitSubject: string;
  readonly allowOpenReview: boolean;
}): Promise<{
  readonly snapshotSha: string;
  readonly configHash: string;
  readonly planHash: string;
  readonly planClusters: readonly Cluster[];
  readonly advisoryIds: readonly string[];
  readonly staleDecisionCount: number;
}> {
  const worktreeDir = await fs.mkdtemp(path.join(os.tmpdir(), "rebadge-sync-wt-"));
  const configBytes = await readOptionalFileBytes(params.mainVfs, params.configPath);
  const decisionsBytes = await readOptionalFileBytes(params.mainVfs, DEFAULT_DECISIONS_PATH);

  try {
    if (params.parentSnapshotSha) {
      // Base the throwaway worktree on the previous snapshot commit so git merge-base stays clean!
      await params.vcs.worktreeAdd(worktreeDir, params.parentSnapshotSha, params.snapshotBranch);
      // Reset worktree files & index to the target upstream tree while keeping HEAD at parentSnapshotSha
      const wtProc = params.proc;
      const cleanOld = await wtProc.execFile("git", ["rm", "-rf", "--quiet", "."], {
        cwd: worktreeDir,
      });
      if (cleanOld.exitCode !== 0 && !cleanOld.stderr.includes("did not match any files")) {
        throw new RebadgeError({
          code: "E_SYNC_FAILED",
          message: `Failed preparing snapshot worktree: ${cleanOld.stderr.trim()}`,
          remediation: "Run `rebadge sync abort` and retry.",
        });
      }
      const checkoutUpstream = await wtProc.execFile(
        "git",
        ["checkout", params.targetUpstreamSha, "--", "."],
        { cwd: worktreeDir },
      );
      if (checkoutUpstream.exitCode !== 0) {
        throw new RebadgeError({
          code: "E_SYNC_FAILED",
          message: `Failed checking out upstream tree ${params.targetUpstreamSha}: ${checkoutUpstream.stderr.trim()}`,
          remediation: "Verify the upstream ref is fetched locally (`git fetch upstream`).",
        });
      }
    } else {
      await params.vcs.worktreeAdd(worktreeDir, params.targetUpstreamSha, params.snapshotBranch);
    }

    const wtVfs = new NodeFileSystem(worktreeDir);
    const wtVcs = new GitVcs(worktreeDir, params.proc);

    // Temporarily mirror config + decisions into worktree for planning (removed before commit)
    const hadConfigInUpstream = await wtVfs.exists(params.configPath);
    const hadDecisionsInUpstream = await wtVfs.exists(DEFAULT_DECISIONS_PATH);
    if (configBytes) await wtVfs.writeBytesAtomic(params.configPath, configBytes);
    if (decisionsBytes) await wtVfs.writeBytesAtomic(DEFAULT_DECISIONS_PATH, decisionsBytes);

    const planRes = await buildPlan({
      vfs: wtVfs,
      vcs: wtVcs,
      adapters: params.adapters,
      reporter: params.reporter,
      configPath: params.configPath,
      useGit: false,
    });

    await applyPlan(planRes.plan, {
      vfs: wtVfs,
      allowOpenReview: params.allowOpenReview,
      allowDirty: true,
      reporter: params.reporter,
    });

    // Clean temporary config/decisions/ledger files so snapshot tree contains ONLY rebranded upstream files
    if (!hadConfigInUpstream && (await wtVfs.exists(params.configPath))) {
      await wtVfs.remove(params.configPath);
    }
    if (!hadDecisionsInUpstream && (await wtVfs.exists(DEFAULT_DECISIONS_PATH))) {
      await wtVfs.remove(DEFAULT_DECISIONS_PATH);
    }
    await fs.rm(path.join(worktreeDir, ".rebadge"), { recursive: true, force: true });

    // Commit snapshot (allow empty commit if tree unchanged on re-baseline)
    await params.proc.execFile("git", ["add", "-A"], { cwd: worktreeDir });
    const trailers = [
      `Rebadge-Upstream: ${params.targetUpstreamSha}`,
      `Rebadge-Upstream-Ref: ${params.upstreamRef}`,
      `Rebadge-Config: ${planRes.resolvedConfig.configHash}`,
      `Rebadge-Plan: ${planRes.plan.planHash}`,
    ];
    const msg = `${params.commitSubject}\n\n${trailers.join("\n")}`;
    const commitRes = await params.proc.execFile("git", ["commit", "--allow-empty", "-m", msg], {
      cwd: worktreeDir,
    });
    if (commitRes.exitCode !== 0) {
      throw new RebadgeError({
        code: "E_SYNC_FAILED",
        message: `Snapshot commit failed: ${commitRes.stderr.trim()}`,
        remediation: "Ensure git user.name and user.email are configured.",
      });
    }

    const shaRes = await params.proc.execFile("git", ["rev-parse", "HEAD"], { cwd: worktreeDir });
    return {
      snapshotSha: shaRes.stdout.trim(),
      configHash: planRes.resolvedConfig.configHash,
      planHash: planRes.plan.planHash,
      planClusters: planRes.clusters,
      advisoryIds: planRes.plan.advisories.map((a) => a.id),
      staleDecisionCount: planRes.staleDecisions.length,
    };
  } finally {
    try {
      await params.vcs.worktreeRemove(worktreeDir);
    } catch {
      // Best-effort cleanup
    }
    await fs.rm(worktreeDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Inspect upstream ref without touching current branch: report new brand-bearing identifiers,
 * high-priority external surfaces, new files, and new advisories (P6.05).
 */
export async function syncRadar(options: SyncCommonOptions): Promise<SyncRadarResult> {
  const proc = options.proc ?? new NodeProcessPort();
  const configPath = options.configPath ?? DEFAULT_CONFIG_PATH;
  const state = await recoverSyncState(options.vfs, options.vcs, {
    cwd: options.cwd,
    proc,
    ...(options.upstreamRef ? { upstreamRef: options.upstreamRef } : {}),
    ...(options.snapshotBranch ? { snapshotBranch: options.snapshotBranch } : {}),
  });

  const targetSha = await options.vcs.revParse(state.upstreamRef);
  if (!targetSha) {
    throw new RebadgeError({
      code: "E_SYNC_FAILED",
      message: `Upstream ref "${state.upstreamRef}" could not be resolved.`,
      remediation: `Fetch the upstream remote first or pass \`--ref <branch-or-sha>\`.`,
    });
  }

  // Current repo baseline clusters & advisories
  const currentPlan = await buildPlan({
    vfs: options.vfs,
    vcs: options.vcs,
    adapters: options.adapters ?? [],
    configPath,
  });
  const knownClusterIds = new Set(currentPlan.clusters.map((c) => c.id));
  const knownAdvisories = new Set(currentPlan.plan.advisories.map((a) => a.id));

  // Inspect target upstream ref in read-only throwaway worktree
  const worktreeDir = await fs.mkdtemp(path.join(os.tmpdir(), "rebadge-radar-wt-"));
  const configBytes = await readOptionalFileBytes(options.vfs, configPath);
  const decisionsBytes = await readOptionalFileBytes(options.vfs, DEFAULT_DECISIONS_PATH);

  try {
    await options.vcs.worktreeAdd(worktreeDir, targetSha);
    const wtVfs = new NodeFileSystem(worktreeDir);
    if (configBytes) await wtVfs.writeBytesAtomic(configPath, configBytes);
    if (decisionsBytes) await wtVfs.writeBytesAtomic(DEFAULT_DECISIONS_PATH, decisionsBytes);

    const upstreamPlan = await buildPlan({
      vfs: wtVfs,
      adapters: options.adapters ?? [],
      configPath,
      useGit: false,
    });

    const newFiles = state.lastUpstreamSha
      ? await options.vcs.diffFiles(state.lastUpstreamSha, targetSha)
      : [];

    const items: RadarItem[] = [];
    for (const cluster of upstreamPlan.clusters) {
      const isNew = !knownClusterIds.has(cluster.id);
      const isHighSurface = RADAR_HIGH_SURFACES.has(cluster.surface);
      const isMedSurface = RADAR_MEDIUM_SURFACES.has(cluster.surface);
      if (!isNew && !isHighSurface && cluster.action !== "review") continue;

      const priority: RadarItem["priority"] = isHighSurface
        ? "high"
        : isMedSurface || cluster.action === "review"
          ? "medium"
          : "low";

      const sample = cluster.sampleSnippets[0];
      const count = cluster.occurrenceIds.length;
      items.push({
        clusterId: cluster.id,
        surface: cluster.surface,
        action: cluster.action,
        count,
        sampleFile: sample?.file ?? cluster.files[0] ?? "",
        sampleSnippet: sample?.snippet ?? "",
        priority,
        reason: isNew
          ? `New ${cluster.surface} cluster introduced in upstream (${count} occurrence(s)).`
          : `Sensitive ${cluster.surface} surface requires review.`,
      });
    }

    const rank: Record<RadarItem["priority"], number> = { high: 0, medium: 1, low: 2 };
    items.sort((a, b) => {
      const pr = rank[a.priority] - rank[b.priority];
      if (pr !== 0) return pr;
      return b.count - a.count;
    });

    const newAdvisoryIds = upstreamPlan.plan.advisories
      .map((a) => a.id)
      .filter((id) => !knownAdvisories.has(id));

    return {
      upstreamRef: state.upstreamRef,
      targetUpstreamSha: targetSha,
      newFiles,
      items,
      newAdvisoryIds,
      staleDecisionCount: upstreamPlan.staleDecisions.length,
    };
  } finally {
    try {
      await options.vcs.worktreeRemove(worktreeDir);
    } catch {
      // ignore
    }
    await fs.rm(worktreeDir, { recursive: true, force: true }).catch(() => undefined);
    void proc;
  }
}

/**
 * Register upstream ref and create the initial rebranded baseline snapshot commit (P6.02).
 */
export async function syncInit(
  options: SyncCommonOptions & { readonly allowOpenReview?: boolean },
): Promise<SyncState> {
  const proc = options.proc ?? new NodeProcessPort();
  const clock: Clock = options.clock ?? new RealClock();
  const reporter: Reporter = options.reporter ?? new NullReporter();
  const configPath = options.configPath ?? DEFAULT_CONFIG_PATH;
  const upstreamRef = options.upstreamRef ?? "upstream/main";
  const snapshotBranch = options.snapshotBranch ?? DEFAULT_SNAPSHOT_BRANCH;

  const targetSha = await options.vcs.revParse(upstreamRef);
  if (!targetSha) {
    throw new RebadgeError({
      code: "E_SYNC_FAILED",
      message: `Upstream ref "${upstreamRef}" not found.`,
      remediation: `Add or fetch the upstream remote (e.g. \`git remote add upstream <url> && git fetch upstream\`) or pass \`--ref <ref>\`.`,
    });
  }

  const snap = await buildSnapshotCommit({
    cwd: options.cwd,
    mainVfs: options.vfs,
    vcs: options.vcs,
    proc,
    adapters: options.adapters ?? [],
    reporter,
    configPath,
    targetUpstreamSha: targetSha,
    upstreamRef,
    snapshotBranch,
    parentSnapshotSha: null,
    commitSubject: `chore(rebadge): baseline upstream snapshot (${targetSha.slice(0, 8)})`,
    allowOpenReview: options.allowOpenReview ?? true,
  });

  // Anchor baseline snapshot into HEAD with `-s ours` when working tree is clean so subsequent
  // `sync run` merges share the rebranded baseline as their git merge-base without altering fork files.
  const wtStatus = await options.vcs.status();
  if (!wtStatus.dirty) {
    await proc.execFile(
      "git",
      [
        "merge",
        "-s",
        "ours",
        "--no-edit",
        "--allow-unrelated-histories",
        "-m",
        `chore(rebadge): anchor baseline upstream snapshot (${targetSha.slice(0, 8)})`,
        snap.snapshotSha,
      ],
      { cwd: options.cwd },
    );
  }

  const state: SyncState = {
    schemaVersion: "1",
    upstreamRef,
    snapshotBranch,
    lastUpstreamSha: targetSha,
    lastSnapshotSha: snap.snapshotSha,
    lastConfigHash: snap.configHash,
    updatedAt: clock.nowIso(),
    source: "state-file",
  };
  await writeSyncState(options.vfs, state);
  return state;
}

/**
 * Report upstream sync status, unmerged commits, force-push detection, and config drift (P6.01, P6.02).
 */
export async function syncStatus(options: SyncCommonOptions): Promise<SyncStatusResult> {
  const proc = options.proc ?? new NodeProcessPort();
  const configPath = options.configPath ?? DEFAULT_CONFIG_PATH;
  const state = await recoverSyncState(options.vfs, options.vcs, {
    cwd: options.cwd,
    proc,
    ...(options.upstreamRef ? { upstreamRef: options.upstreamRef } : {}),
    ...(options.snapshotBranch ? { snapshotBranch: options.snapshotBranch } : {}),
  });
  const resolved = await loadResolvedConfig({ vfs: options.vfs, configPath });
  const currentUpstreamSha = await options.vcs.revParse(state.upstreamRef);

  let commitsBehind: readonly { readonly sha: string; readonly subject: string }[] = [];
  let forcePushed = false;

  if (state.lastUpstreamSha && currentUpstreamSha && state.lastUpstreamSha !== currentUpstreamSha) {
    const base = await options.vcs.mergeBase(state.lastUpstreamSha, currentUpstreamSha);
    if (base !== state.lastUpstreamSha) {
      forcePushed = true;
    } else {
      commitsBehind = await options.vcs.listCommitsBetween(
        state.lastUpstreamSha,
        currentUpstreamSha,
      );
    }
  }

  return {
    state,
    currentUpstreamSha,
    commitsBehind,
    forcePushed,
    configDrift: Boolean(state.lastConfigHash && state.lastConfigHash !== resolved.configHash),
    currentConfigHash: resolved.configHash,
    recoveredFromTrailers: state.source === "git-trailers",
  };
}

/**
 * Execute an upstream sync: re-baseline on config drift if needed, snapshot & rebrand the
 * new upstream commit, report new-identifier radar & fork overlaps, and merge into current branch
 * unless `--snapshot-only` is set (P6.03, P6.04, P6.06, P6.07).
 */
export async function syncRun(options: SyncRunOptions): Promise<SyncRunResult> {
  const proc = options.proc ?? new NodeProcessPort();
  const clock: Clock = options.clock ?? new RealClock();
  const reporter: Reporter = options.reporter ?? new NullReporter();
  const configPath = options.configPath ?? DEFAULT_CONFIG_PATH;

  const status = await options.vcs.status();
  if (status.dirty && !options.allowDirty) {
    throw new RebadgeError({
      code: "E_DIRTY_WORKTREE",
      message: `Cannot run \`rebadge sync run\` on a dirty working tree (${status.modifiedFiles.length} modified file(s)).`,
      remediation: "Commit or stash your changes first, or pass `--allow-dirty`.",
    });
  }

  const st = await syncStatus(options);
  const { state } = st;
  if (!st.currentUpstreamSha) {
    throw new RebadgeError({
      code: "E_SYNC_FAILED",
      message: `Upstream ref "${state.upstreamRef}" could not be resolved.`,
      remediation: "Fetch upstream first (`git fetch upstream`) or pass `--ref <rev>`.",
    });
  }
  if (st.forcePushed) {
    throw new RebadgeError({
      code: "E_SYNC_FAILED",
      message: `Upstream ref "${state.upstreamRef}" appears to have been force-pushed (last synced ${state.lastUpstreamSha?.slice(0, 8)} is not an ancestor of ${st.currentUpstreamSha.slice(0, 8)}).`,
      remediation: "Inspect upstream history manually and re-initialize with `rebadge sync init`.",
    });
  }

  // Run new-identifier radar before mutating branch
  const radar = await syncRadar(options);

  let parentSnapshotSha = state.lastSnapshotSha;
  let rebaselineSha: string | undefined;

  // P6.07: If config/decisions changed since last snapshot, emit an explicit re-baseline commit first
  if (st.configDrift && state.lastUpstreamSha && parentSnapshotSha) {
    const rebased = await buildSnapshotCommit({
      cwd: options.cwd,
      mainVfs: options.vfs,
      vcs: options.vcs,
      proc,
      adapters: options.adapters ?? [],
      reporter,
      configPath,
      targetUpstreamSha: state.lastUpstreamSha,
      upstreamRef: state.upstreamRef,
      snapshotBranch: state.snapshotBranch,
      parentSnapshotSha,
      commitSubject: `chore(rebadge): re-baseline snapshot for updated config (${st.currentConfigHash.slice(0, 8)})`,
      allowOpenReview: options.allowOpenReview ?? true,
    });
    rebaselineSha = rebased.snapshotSha;
    parentSnapshotSha = rebased.snapshotSha;
  }

  // Create new transformed snapshot commit at currentUpstreamSha
  const snap = await buildSnapshotCommit({
    cwd: options.cwd,
    mainVfs: options.vfs,
    vcs: options.vcs,
    proc,
    adapters: options.adapters ?? [],
    reporter,
    configPath,
    targetUpstreamSha: st.currentUpstreamSha,
    upstreamRef: state.upstreamRef,
    snapshotBranch: state.snapshotBranch,
    parentSnapshotSha,
    commitSubject: `chore(rebadge): rebrand upstream snapshot (${st.currentUpstreamSha.slice(0, 8)})`,
    allowOpenReview: options.allowOpenReview ?? true,
  });

  // Compute fork-modified files overlapping upstream diff (P6.06)
  const forkModified = state.lastSnapshotSha
    ? new Set(await options.vcs.diffFiles(state.lastSnapshotSha, "HEAD"))
    : new Set<string>();
  const upstreamChanged = state.lastUpstreamSha
    ? await options.vcs.diffFiles(state.lastUpstreamSha, st.currentUpstreamSha)
    : [];
  const forkOverlapFiles = upstreamChanged.filter((f) => forkModified.has(f));

  const nextState: SyncState = {
    schemaVersion: "1",
    upstreamRef: state.upstreamRef,
    snapshotBranch: state.snapshotBranch,
    lastUpstreamSha: st.currentUpstreamSha,
    lastSnapshotSha: snap.snapshotSha,
    lastConfigHash: snap.configHash,
    updatedAt: clock.nowIso(),
    source: "state-file",
  };

  if (options.snapshotOnly) {
    await writeSyncState(options.vfs, nextState);
    return {
      upstreamRef: state.upstreamRef,
      targetUpstreamSha: st.currentUpstreamSha,
      snapshotSha: snap.snapshotSha,
      ...(rebaselineSha ? { rebaselineSha } : {}),
      merged: false,
      cleanMerge: true,
      conflictFiles: [],
      conflictHotspots: [],
      forkOverlapFiles,
      radar,
      state: nextState,
    };
  }

  // Merge snapshot commit into current fork branch (never auto-resolves, never pushes)
  const mergeRes = await options.vcs.merge(
    snap.snapshotSha,
    `Merge upstream snapshot ${st.currentUpstreamSha.slice(0, 8)} via rebadge`,
  );
  await writeSyncState(options.vfs, nextState);

  const conflictHotspots: ConflictHotspot[] = mergeRes.conflictFiles.map((file) => {
    if (forkModified.has(file)) {
      return {
        file,
        kind: "fork-overlap",
        hint: "File was modified by fork patches since last snapshot; review carefully to keep fork customizations.",
      };
    }
    return {
      file,
      kind: "real-conflict",
      hint: "Concurrent upstream change; resolve manually and run `rebadge verify` after committing.",
    };
  });

  return {
    upstreamRef: state.upstreamRef,
    targetUpstreamSha: st.currentUpstreamSha,
    snapshotSha: snap.snapshotSha,
    ...(rebaselineSha ? { rebaselineSha } : {}),
    merged: mergeRes.clean,
    cleanMerge: mergeRes.clean,
    conflictFiles: mergeRes.conflictFiles,
    conflictHotspots,
    forkOverlapFiles,
    radar,
    state: nextState,
  };
}

/**
 * Clean up any dangling sync worktrees and remove the snapshot branch if requested (P6.03).
 */
export async function syncAbort(
  options: SyncCommonOptions & { readonly deleteSnapshotBranch?: boolean },
): Promise<{ readonly pruned: boolean; readonly branchDeleted: boolean }> {
  const proc = options.proc ?? new NodeProcessPort();
  await proc.execFile("git", ["worktree", "prune"], { cwd: options.cwd });

  let branchDeleted = false;
  if (options.deleteSnapshotBranch) {
    const branch = options.snapshotBranch ?? DEFAULT_SNAPSHOT_BRANCH;
    const del = await proc.execFile("git", ["branch", "-D", branch], { cwd: options.cwd });
    branchDeleted = del.exitCode === 0;
  }

  return { pruned: true, branchDeleted };
}
