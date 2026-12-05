/**
 * Orchestrated runner executing all 16 universal invariants (I1–I16) over an isolated clone
 * of any FileSystem (P5.01, plans/11-testing-and-conformance.md).
 */
import {
  applyPlan,
  buildPlan,
  undoPlan,
  type AdapterHook,
  type BuildPlanOptions,
  type FileSystem,
  type PlanBuildResult,
  type Vcs,
} from "@rebadge/engine";
import {
  checkI10EncodingEolMode,
  checkI11Determinism,
  checkI12Undo,
  checkI13DriftRefusal,
  checkI14LockfilesUntouched,
  checkI15Atomicity,
  checkI16NoCodeExecution,
  checkI1Idempotence,
  checkI2RoundTrip,
  checkI3ProtectedSpans,
  checkI4NoStrayOldForms,
  checkI5WordAlignment,
  checkI6StylePreservation,
  checkI7PathConsistency,
  checkI8NoCollisions,
  checkI9BinaryIntact,
  cloneSnapshotToMemoryFs,
  snapshotVfs,
  SpyProcessPort,
  type InvariantResult,
  type TreeSnapshot,
} from "./invariants.js";

export interface RunAllInvariantsOptions {
  readonly vfs: FileSystem;
  readonly vcs?: Vcs;
  readonly adapters?: readonly AdapterHook[];
  readonly from: string;
  readonly to: string;
  readonly presets?: readonly string[];
}

export interface FullInvariantRun {
  readonly results: readonly InvariantResult[];
  readonly allPassed: boolean;
  readonly planResult: PlanBuildResult;
  readonly afterSnapshot: TreeSnapshot;
}

/**
 * Execute the full universal invariant suite I1–I16 against an isolated clone of `vfs`.
 * Never mutates the caller's `vfs`.
 */
export async function runAllInvariants(
  options: RunAllInvariantsOptions,
): Promise<FullInvariantRun> {
  const before = await snapshotVfs(options.vfs);
  const spy = new SpyProcessPort();
  const basePlanOpts = (vfs: FileSystem, from: string, to: string): BuildPlanOptions => ({
    vfs,
    ...(options.vcs ? { vcs: options.vcs } : {}),
    ...(options.adapters ? { adapters: options.adapters } : {}),
    cliOverrides: {
      from,
      to,
      ...(options.presets ? { presets: options.presets } : {}),
    },
  });

  // Run 1: Forward plan & apply on fresh clone
  const workFs = await cloneSnapshotToMemoryFs(before);
  const planResult = await buildPlan(basePlanOpts(workFs, options.from, options.to));
  await applyPlan(planResult.plan, {
    vfs: workFs,
    proc: spy,
    allowOpenReview: true,
    allowDirty: true,
  });
  const after = await snapshotVfs(workFs);

  // I1: Idempotence (re-plan on `after`)
  const afterPlan = await buildPlan(basePlanOpts(workFs, options.from, options.to));
  const i1 = checkI1Idempotence(afterPlan);

  // I2: Round-trip (B -> A on fresh clone of `after`)
  const rtFs = await cloneSnapshotToMemoryFs(after);
  const backPlan = await buildPlan(basePlanOpts(rtFs, options.to, options.from));
  await applyPlan(backPlan.plan, {
    vfs: rtFs,
    proc: spy,
    allowOpenReview: true,
    allowDirty: true,
  });
  const roundTripped = await snapshotVfs(rtFs);
  const i2 = checkI2RoundTrip(before, roundTripped);

  // I3–I10, I14
  const skippedFiles = new Set(
    planResult.inventory.entries.filter((e) => !e.editable).map((e) => e.path),
  );
  const i3 = checkI3ProtectedSpans(before, after, planResult);
  const i4 = checkI4NoStrayOldForms(after, planResult.resolvedConfig.from, skippedFiles, afterPlan);
  const i5 = checkI5WordAlignment(before, planResult);
  const i6 = checkI6StylePreservation(planResult.occurrences);
  const i7 = checkI7PathConsistency(after, planResult);
  const i8 = checkI8NoCollisions(before, after);
  const i9 = checkI9BinaryIntact(before, after, planResult);
  const i10 = checkI10EncodingEolMode(before, after, planResult);
  const i14 = checkI14LockfilesUntouched(before, after, planResult);

  // I11: Determinism (reversed insertion order)
  const revFs = await cloneSnapshotToMemoryFs(before, { reverseOrder: true });
  const revPlan = await buildPlan(basePlanOpts(revFs, options.from, options.to));
  const i11 = checkI11Determinism(planResult.plan.planHash, revPlan.plan.planHash);

  // I12: Undo on `workFs`
  await undoPlan({ vfs: workFs });
  const afterUndo = await snapshotVfs(workFs);
  const i12 = checkI12Undo(before, afterUndo);

  // I13: Drift refusal
  let i13: InvariantResult;
  const firstEditable = planResult.plan.files[0];
  if (firstEditable) {
    const driftFs = await cloneSnapshotToMemoryFs(before);
    await driftFs.writeBytesAtomic(
      firstEditable.path,
      new TextEncoder().encode("// mutated after plan\n"),
    );
    const snapBeforeDriftApply = await snapshotVfs(driftFs);
    let rejected = false;
    try {
      await applyPlan(planResult.plan, {
        vfs: driftFs,
        proc: spy,
        allowOpenReview: true,
        allowDirty: true,
      });
    } catch {
      rejected = true;
    }
    const snapAfterDriftApply = await snapshotVfs(driftFs);
    const unchanged =
      snapBeforeDriftApply.files.get(firstEditable.path)?.hash ===
      snapAfterDriftApply.files.get(firstEditable.path)?.hash;
    i13 = checkI13DriftRefusal(rejected, unchanged);
  } else {
    i13 = {
      id: "I13",
      name: "Plan drift refusal",
      passed: true,
      detail: "No file edits in plan (vacuously satisfied).",
    };
  }

  // I15: Atomicity (fault injection mid-apply)
  let i15: InvariantResult;
  if (planResult.plan.files.length > 0) {
    const faultFs = await cloneSnapshotToMemoryFs(before);
    faultFs.injectFault("write", { afterCalls: 0 });
    let threw = false;
    try {
      await applyPlan(planResult.plan, {
        vfs: faultFs,
        proc: spy,
        allowOpenReview: true,
        allowDirty: true,
      });
    } catch {
      threw = true;
    }
    const afterFault = await snapshotVfs(faultFs);
    i15 = checkI15Atomicity(before, afterFault, threw);
  } else {
    i15 = {
      id: "I15",
      name: "Transactional atomicity",
      passed: true,
      detail: "No file edits in plan (vacuously satisfied).",
    };
  }

  // I16: No code execution
  const i16 = checkI16NoCodeExecution(spy);

  const results: InvariantResult[] = [
    i1,
    i2,
    i3,
    i4,
    i5,
    i6,
    i7,
    i8,
    i9,
    i10,
    i11,
    i12,
    i13,
    i14,
    i15,
    i16,
  ];

  return {
    results,
    allPassed: results.every((r) => r.passed),
    planResult,
    afterSnapshot: after,
  };
}
