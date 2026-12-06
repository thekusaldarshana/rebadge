/**
 * Transactional Plan Apply, Ledger, Byte-Identical Undo, and Optional Regenerate/Commit
 * (P2.07, P2.08, P2.09, P2.11, plans/05-engine-pipeline.md).
 *
 * Invariants enforced:
 * - I8: File mode, encoding, BOM, and line endings preserved.
 * - I9: Deepest-first renames + two-step temp dance for case-only renames on case-insensitive FS.
 * - I12: Byte-identical undo from `.rebadge/ledger/<planHash>.json`.
 * - I13: Drift refusal when any target file's hash changed since planning.
 * - I14: Lockfiles never text-edited; regenerate commands run ONLY with explicit flag via ProcessPort.
 * - I15: Transactional fault rollback leaves the tree untouched on any mid-apply failure.
 */
import { applyTextEdits, RebadgeError, sha256Hex } from "@rebadge/core";
import type { PlanArtifact } from "@rebadge/presets";
import { decodeBytes, encodeWithOriginalFormat } from "./inventory.js";
import { verifyPlanIntegrity } from "./plan-artifact.js";
import type {
  Clock,
  FileSystem,
  ProcessPort,
  ProcessResult,
  RandomPort,
  Reporter,
  Vcs,
} from "./ports.js";
import { NodeRandomPort, NullReporter, RealClock } from "./vcs.js";

export const LEDGER_DIR = ".rebadge/ledger";
export const LATEST_LEDGER_PATH = ".rebadge/ledger/latest.json";

export interface LedgerFileSnapshot {
  readonly path: string;
  readonly mode: number;
  readonly contentHashBefore: string;
  readonly contentBase64Before: string;
}

export interface LedgerRenameRecord {
  readonly from: string;
  readonly to: string;
  readonly kind: "file" | "dir";
}

export interface ApplyLedger {
  readonly schemaVersion: "1";
  readonly planHash: string;
  readonly appliedAt: string;
  readonly files: readonly LedgerFileSnapshot[];
  readonly renames: readonly LedgerRenameRecord[];
  readonly commitSha?: string;
}

export interface ApplyPlanOptions {
  readonly vfs: FileSystem;
  readonly vcs?: Vcs;
  readonly proc?: ProcessPort;
  readonly clock?: Clock;
  readonly random?: RandomPort;
  readonly reporter?: Reporter;
  readonly allowOpenReview?: boolean;
  readonly allowDirty?: boolean;
  readonly expectedPlanHash?: string;
  readonly regenerate?: boolean;
  readonly commit?: boolean;
  readonly commitMessage?: string;
  readonly cwdForProcess?: string;
}

export interface RegenerateOutcome {
  readonly path: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly result: ProcessResult;
}

export interface ApplyPlanResult {
  readonly planHash: string;
  readonly filesModified: number;
  readonly renamesApplied: number;
  readonly ledgerPath: string;
  readonly commitSha?: string;
  readonly regenerateResults: readonly RegenerateOutcome[];
}

export interface UndoPlanResult {
  readonly planHash: string;
  readonly filesRestored: number;
  readonly renamesReverted: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

function base64ToBytes(b64: string): Uint8Array {
  const buf = Buffer.from(b64, "base64");
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

async function renameWithCaseSafeDance(
  vfs: FileSystem,
  from: string,
  to: string,
  random: RandomPort,
): Promise<void> {
  if (from === to) return;
  const isCaseOnly = from.toLowerCase() === to.toLowerCase();
  if (isCaseOnly && !vfs.caseSensitive) {
    const tmp = `${from}.__rebadge_case_${random.hex(6)}`;
    await vfs.rename(from, tmp);
    try {
      await vfs.rename(tmp, to);
    } catch (err) {
      // Best effort restore temp -> from before propagating
      try {
        await vfs.rename(tmp, from);
      } catch {
        // ignore rollback error here, outer rollback handles it
      }
      throw err;
    }
    return;
  }
  await vfs.rename(from, to);
}

/**
 * Transactionally apply a validated PlanArtifact to `vfs`.
 */
export async function applyPlan(
  plan: PlanArtifact,
  options: ApplyPlanOptions,
): Promise<ApplyPlanResult> {
  const { vfs, vcs, proc } = options;
  const clock: Clock = options.clock ?? new RealClock();
  const random: RandomPort = options.random ?? new NodeRandomPort();
  const reporter: Reporter = options.reporter ?? new NullReporter();
  const startMs = clock.nowMs();

  reporter.emit({ type: "stage:start", stage: "apply", detail: `plan ${plan.planHash}` });

  // 1. Preconditions & ADR-0004 plan integrity verification
  verifyPlanIntegrity(plan);

  if (options.expectedPlanHash && options.expectedPlanHash !== plan.planHash) {
    throw new RebadgeError({
      code: "E_PLAN_DRIFT",
      message: `Expected plan hash "${options.expectedPlanHash}" does not match current plan "${plan.planHash}".`,
      remediation: "Re-run `rebadge plan` and confirm the updated plan hash before applying.",
    });
  }

  if (plan.review.length > 0 && !options.allowOpenReview) {
    throw new RebadgeError({
      code: "E_REVIEW_REQUIRED",
      message: `Cannot apply plan while ${plan.review.length} review cluster(s) remain undecided.`,
      remediation:
        "Run `rebadge review` and `rebadge decide`, or pass `--allow-open` to keep undecided items untouched.",
    });
  }

  if (vcs && !options.allowDirty) {
    const status = await vcs.status();
    if (status.isRepo && status.dirty) {
      throw new RebadgeError({
        code: "E_DIRTY_WORKTREE",
        message: `Git working tree has uncommitted changes (${status.modifiedFiles.length} file(s)).`,
        remediation: "Commit or stash your changes first, or pass `--allow-dirty` to proceed.",
      });
    }
  }

  // 2. Drift check & snapshot all files to modify before touching disk
  const snapshots: LedgerFileSnapshot[] = [];
  const preparedWrites: {
    readonly path: string;
    readonly mode: number;
    readonly nextBytes: Uint8Array;
  }[] = [];

  for (const fileChange of plan.files) {
    if (!(await vfs.exists(fileChange.path))) {
      throw new RebadgeError({
        code: "E_PLAN_DRIFT",
        message: `Planned file "${fileChange.path}" no longer exists on disk.`,
        remediation: "Re-run `rebadge plan` to refresh the plan against the current working tree.",
      });
    }
    const stat = await vfs.stat(fileChange.path);
    const currentBytes = await vfs.readBytes(fileChange.path);
    const currentHash = sha256Hex(currentBytes);
    if (currentHash !== fileChange.contentHash) {
      throw new RebadgeError({
        code: "E_PLAN_DRIFT",
        message: `File "${fileChange.path}" has changed since plan "${plan.planHash}" was built (expected ${fileChange.contentHash.slice(0, 12)}, got ${currentHash.slice(0, 12)}).`,
        remediation: "Re-run `rebadge plan` before applying.",
      });
    }

    const decoded = decodeBytes(currentBytes);
    if (decoded.text === undefined) {
      throw new RebadgeError({
        code: "E_PLAN_DRIFT",
        message: `File "${fileChange.path}" is no longer readable as text.`,
        remediation: "Re-run `rebadge plan`.",
      });
    }

    const rewritten = applyTextEdits(decoded.text, fileChange.edits);
    const nextBytes = encodeWithOriginalFormat(rewritten, decoded.encoding, decoded.eol);

    snapshots.push({
      path: fileChange.path,
      mode: stat.mode,
      contentHashBefore: currentHash,
      contentBase64Before: bytesToBase64(currentBytes),
    });
    preparedWrites.push({
      path: fileChange.path,
      mode: stat.mode,
      nextBytes,
    });
  }

  // Verify rename sources exist and targets don't unexpectedly collide
  for (const r of plan.renames) {
    if (!(await vfs.exists(r.from))) {
      throw new RebadgeError({
        code: "E_PLAN_DRIFT",
        message: `Planned rename source "${r.from}" does not exist.`,
        remediation: "Re-run `rebadge plan` before applying.",
      });
    }
  }

  // 3. Execute writes + renames transactionally with complete rollback on failure (I15)
  const writtenSnapshots: LedgerFileSnapshot[] = [];
  const appliedRenames: LedgerRenameRecord[] = [];

  const rollback = async (): Promise<void> => {
    // First revert renames in reverse order
    for (let i = appliedRenames.length - 1; i >= 0; i--) {
      const rec = appliedRenames[i];
      if (!rec) continue;
      try {
        await renameWithCaseSafeDance(vfs, rec.to, rec.from, random);
      } catch {
        // Continue best-effort rollback of remaining entries
      }
    }
    // Then restore original file contents and modes
    for (let i = writtenSnapshots.length - 1; i >= 0; i--) {
      const snap = writtenSnapshots[i];
      if (!snap) continue;
      try {
        await vfs.writeBytesAtomic(snap.path, base64ToBytes(snap.contentBase64Before), snap.mode);
      } catch {
        // Continue best-effort rollback
      }
    }
  };

  try {
    for (let i = 0; i < preparedWrites.length; i++) {
      const item = preparedWrites[i];
      const snap = snapshots[i];
      if (!item || !snap) continue;
      writtenSnapshots.push(snap);
      await vfs.writeBytesAtomic(item.path, item.nextBytes, item.mode);
    }

    for (const r of plan.renames) {
      await renameWithCaseSafeDance(vfs, r.from, r.to, random);
      appliedRenames.push({ from: r.from, to: r.to, kind: r.kind });
    }
  } catch (err) {
    await rollback();
    if (err instanceof RebadgeError) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new RebadgeError({
      code: "E_APPLY_FAILED",
      message: `Apply failed mid-transaction and was rolled back cleanly: ${detail}`,
      remediation: "Inspect filesystem permissions or disk space and retry `rebadge apply`.",
    });
  }

  // 4. Optional regenerate commands (I14: never run unless explicitly requested)
  const regenerateResults: RegenerateOutcome[] = [];
  if (options.regenerate && plan.regenerate.length > 0) {
    if (!proc) {
      throw new RebadgeError({
        code: "E_APPLY_FAILED",
        message: "Cannot run regenerate steps without a ProcessPort.",
        remediation: "Supply a ProcessPort or omit `--regenerate`.",
      });
    }
    for (const step of plan.regenerate) {
      const result = await proc.execFile(step.command, step.args, {
        cwd: options.cwdForProcess ?? vfs.root,
        timeoutMs: 300_000,
      });
      regenerateResults.push({
        path: step.path,
        command: step.command,
        args: step.args,
        result,
      });
    }
  }

  // 5. Optional single git commit with Rebadge-Plan trailer
  let commitSha: string | undefined;
  if (options.commit && vcs && (await vcs.isGitRepo())) {
    const message = options.commitMessage ?? `chore(rebadge): apply plan ${plan.planHash}`;
    commitSha = await vcs.commit(message, {
      "Rebadge-Plan": plan.planHash,
    });
  }

  // 6. Persist undo ledger
  const ledger: ApplyLedger = {
    schemaVersion: "1",
    planHash: plan.planHash,
    appliedAt: clock.nowIso(),
    files: snapshots,
    renames: appliedRenames,
    ...(commitSha !== undefined ? { commitSha } : {}),
  };
  const ledgerPath = `${LEDGER_DIR}/${plan.planHash}.json`;
  const ledgerBytes = new TextEncoder().encode(`${JSON.stringify(ledger, null, 2)}\n`);
  await vfs.writeBytesAtomic(ledgerPath, ledgerBytes);
  await vfs.writeBytesAtomic(LATEST_LEDGER_PATH, ledgerBytes);

  reporter.emit({
    type: "stage:end",
    stage: "apply",
    durationMs: clock.nowMs() - startMs,
    detail: `${preparedWrites.length} files modified, ${appliedRenames.length} renames`,
  });

  return {
    planHash: plan.planHash,
    filesModified: preparedWrites.length,
    renamesApplied: appliedRenames.length,
    ledgerPath,
    ...(commitSha !== undefined ? { commitSha } : {}),
    regenerateResults,
  };
}

/**
 * Restore the exact pre-apply working tree byte-for-byte from `.rebadge/ledger/` (I12).
 */
export async function undoPlan(options: {
  readonly vfs: FileSystem;
  readonly planHash?: string;
  readonly random?: RandomPort;
  readonly reporter?: Reporter;
  readonly clock?: Clock;
}): Promise<UndoPlanResult> {
  const { vfs } = options;
  const random: RandomPort = options.random ?? new NodeRandomPort();
  const reporter: Reporter = options.reporter ?? new NullReporter();
  const clock: Clock = options.clock ?? new RealClock();
  const startMs = clock.nowMs();

  const ledgerPath = options.planHash
    ? `${LEDGER_DIR}/${options.planHash}.json`
    : LATEST_LEDGER_PATH;

  if (!(await vfs.exists(ledgerPath))) {
    throw new RebadgeError({
      code: "E_UNDO_FAILED",
      message: `No apply ledger found at "${ledgerPath}".`,
      remediation: "Nothing to undo, or check `.rebadge/ledger/` for available plan hashes.",
    });
  }

  const raw = decodeBytes(await vfs.readBytes(ledgerPath));
  if (!raw.text) {
    throw new RebadgeError({
      code: "E_UNDO_FAILED",
      message: `Ledger file "${ledgerPath}" is corrupted or unreadable.`,
      remediation: "Use `git checkout` or `git revert` to restore your repository state.",
    });
  }

  const ledger = JSON.parse(raw.text) as ApplyLedger;
  reporter.emit({ type: "stage:start", stage: "undo", detail: `plan ${ledger.planHash}` });

  // 1. Revert renames in exact reverse order (shallowest-first)
  for (let i = ledger.renames.length - 1; i >= 0; i--) {
    const rec = ledger.renames[i];
    if (!rec) continue;
    if (await vfs.exists(rec.to)) {
      await renameWithCaseSafeDance(vfs, rec.to, rec.from, random);
    }
  }

  // 2. Restore original file bytes and modes
  for (const snap of ledger.files) {
    await vfs.writeBytesAtomic(snap.path, base64ToBytes(snap.contentBase64Before), snap.mode);
  }

  reporter.emit({
    type: "stage:end",
    stage: "undo",
    durationMs: clock.nowMs() - startMs,
    detail: `${ledger.files.length} files restored, ${ledger.renames.length} renames reverted`,
  });

  return {
    planHash: ledger.planHash,
    filesRestored: ledger.files.length,
    renamesReverted: ledger.renames.length,
  };
}
