/**
 * Non-destructive repository evaluation runner producing a validated Scorecard (P5.05).
 * Runs plan + apply + verify + undo inside an OverlayFileSystem so the real tree is never mutated.
 */
import { ScorecardSchema, type Scorecard } from "@rebadge/presets";
import { applyPlan, undoPlan } from "./apply.js";
import { buildPlan, TOOL_VERSION, type BuildPlanOptions } from "./plan.js";
import type { ProcessPort } from "./ports.js";
import { verifyRepo } from "./verify.js";
import { OverlayFileSystem } from "./vfs.js";

export interface EvaluateRepoOptions extends BuildPlanOptions {
  readonly projectName?: string;
  readonly proc?: ProcessPort;
  readonly runOracle?: boolean;
}

export async function evaluateRepo(options: EvaluateRepoOptions): Promise<Scorecard> {
  const startMs = Date.now();
  const project = options.projectName ?? (options.vfs.root.split("/").pop() || "repo");

  // 1. Determinism check (I11): run buildPlan twice on base VFS
  const planA = await buildPlan(options);
  const planB = await buildPlan(options);
  const planDeterministic = planA.plan.planHash === planB.plan.planHash;

  // 2. Lockfile untouched check (I14): no lockfile appears in plan.files
  const lockfilePaths = new Set(
    planA.inventory.entries.filter((e) => e.isLockfile).map((e) => e.path),
  );
  const editedLockfiles = planA.plan.files.filter((f) => lockfilePaths.has(f.path));

  // 3. Apply + Verify + Undo inside OverlayFileSystem (never touches real disk)
  const overlay = new OverlayFileSystem(options.vfs);
  let leftovers = 0;
  let idempotent = true;
  let undoByteIdentical = true;
  let protectedIntact = true;
  let oracleRan = false;
  let oraclePassed = true;
  let oracleDurationMs = 0;
  let oracleCommands: string[] = [];

  try {
    await applyPlan(planA.plan, {
      vfs: overlay,
      allowOpenReview: true,
      allowDirty: true,
    });

    const verify = await verifyRepo({
      ...options,
      vfs: overlay,
      useGit: false,
      ...(options.runOracle !== undefined ? { runOracle: options.runOracle } : {}),
      ...(options.proc ? { proc: options.proc } : {}),
    });
    leftovers = verify.leftovers.length;
    idempotent = verify.idempotent;
    oracleRan = verify.oracle.ran;
    oraclePassed = verify.oracle.passed;
    oracleDurationMs = verify.oracle.durationMs;
    oracleCommands = verify.oracle.outcomes.map((o) => o.command);

    // Check protected spans remained intact
    const protectedOccs = planA.occurrences.filter(
      (o) => o.where.kind === "content" && o.decision?.action === "protect",
    );
    const renameMap = new Map(planA.plan.renames.map((r) => [r.from, r.to]));
    for (const occ of protectedOccs.slice(0, 50)) {
      const targetPath = renameMap.get(occ.where.file) ?? occ.where.file;
      if (await overlay.exists(targetPath)) {
        const text = new TextDecoder().decode(await overlay.readBytes(targetPath));
        if (!text.includes(occ.matched.text)) {
          protectedIntact = false;
          break;
        }
      }
    }

    // Undo and verify every originally edited file matches original hash byte-for-byte
    await undoPlan({ vfs: overlay, planHash: planA.plan.planHash });
    for (const f of planA.plan.files) {
      const before = await options.vfs.readBytes(f.path);
      const after = await overlay.readBytes(f.path);
      if (before.length !== after.length || before.some((b, idx) => b !== after[idx])) {
        undoByteIdentical = false;
        break;
      }
    }
  } catch {
    undoByteIdentical = false;
    idempotent = false;
  }

  const wallTimeMs = Date.now() - startMs;
  const peakRssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;

  const totalOcc = planA.plan.summary.occurrencesTotal;
  const reviewItems = planA.plan.summary.review;
  const autoDecided = totalOcc - reviewItems;
  const autoDecidedPct = totalOcc === 0 ? 100 : Math.round((autoDecided / totalOcc) * 1000) / 10;
  const reviewPer1k =
    totalOcc === 0 ? 0 : Math.round((planA.plan.summary.reviewClusters / totalOcc) * 10000) / 10;

  const advisoriesBySeverity: Record<string, number> = { info: 0, warn: 0, action: 0 };
  for (const adv of planA.plan.advisories) {
    advisoriesBySeverity[adv.severity] = (advisoriesBySeverity[adv.severity] ?? 0) + 1;
  }

  const invariants = [
    {
      id: "I1",
      name: "No leftover rewritable occurrences",
      passed: leftovers === 0,
      detail: leftovers === 0 ? "0 leftovers after apply" : `${leftovers} leftover occurrence(s)`,
    },
    {
      id: "I2",
      name: "Idempotent second pass",
      passed: idempotent,
      detail: idempotent
        ? "Second plan produces 0 edits and 0 renames"
        : "Second pass produced mutations",
    },
    {
      id: "I3",
      name: "Protected spans intact",
      passed: protectedIntact,
      detail: protectedIntact
        ? "All sampled protected spans preserved"
        : "A protected span was altered",
    },
    {
      id: "I11",
      name: "Plan determinism",
      passed: planDeterministic,
      detail: planDeterministic
        ? `Identical planHash ${planA.plan.planHash}`
        : `Hash mismatch (${planA.plan.planHash} vs ${planB.plan.planHash})`,
    },
    {
      id: "I12",
      name: "Byte-identical undo",
      passed: undoByteIdentical,
      detail: undoByteIdentical
        ? "All files restored byte-for-byte"
        : "Undo differed from original bytes",
    },
    {
      id: "I14",
      name: "Lockfiles untouched by text edits",
      passed: editedLockfiles.length === 0,
      detail:
        editedLockfiles.length === 0
          ? "0 lockfiles text-edited"
          : `Edited lockfiles: ${editedLockfiles.map((f) => f.path).join(", ")}`,
    },
  ];

  return ScorecardSchema.parse({
    schemaVersion: "1",
    project,
    toolVersion: TOOL_VERSION,
    treeHash: planA.inventory.treeHash,
    invariants,
    metrics: {
      filesScanned: planA.plan.summary.filesScanned,
      occurrencesTotal: totalOcc,
      rewrites: planA.plan.summary.rewrites,
      protected: planA.plan.summary.protected,
      reviewItems,
      reviewPer1k,
      autoDecidedPct,
      leftovers,
      advisoriesBySeverity,
      wallTimeMs,
      peakRssMb,
    },
    oracle: {
      ran: oracleRan,
      passed: oraclePassed,
      durationMs: oracleDurationMs,
      commands: oracleCommands,
    },
  });
}
