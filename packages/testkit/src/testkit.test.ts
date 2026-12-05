import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_ADAPTERS } from "@rebadge/adapters";
import { buildPlan, FakeVcs, MemoryFileSystem, NodeFileSystem } from "@rebadge/engine";
import {
  assertPermissiveLicense,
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
  compareParityTrees,
  generateCaseOnlyRenameFixture,
  generateCollidingRenameFixture,
  generateCommonWordBrandFixture,
  generateEncodingAndEolFixture,
  generateHostileFilenamesFixture,
  generateMinifiedAndGeneratedFixture,
  generateSubstringBrandFixture,
  runAllInvariants,
  snapshotVfs,
  SpyProcessPort,
} from "./index.js";

describe("@rebadge/testkit — Phase 5 universal invariants, adversarial fixtures, and parity", () => {
  it("passes all 16 universal invariants (I1–I16) on seeded adversarial fixtures (P5.01, P5.02, P5.08)", async () => {
    const fixtures = [
      await generateSubstringBrandFixture(42),
      await generateCommonWordBrandFixture(101),
      await generateEncodingAndEolFixture(7),
      await generateCaseOnlyRenameFixture(19),
      await generateMinifiedAndGeneratedFixture(23),
      await generateHostileFilenamesFixture(37),
    ];

    for (const fx of fixtures) {
      const res = await runAllInvariants({
        vfs: fx.vfs,
        vcs: new FakeVcs({ isRepo: false }),
        adapters: ALL_ADAPTERS,
        from: fx.from,
        to: fx.to,
        presets: fx.presets,
      });

      const failed = res.results.filter((r) => !r.passed);
      expect(
        failed,
        `Fixture ${fx.name} failed invariants: ${failed.map((f) => `${f.id}:${f.detail}`).join("; ")}`,
      ).toHaveLength(0);
      expect(res.results).toHaveLength(16);
      expect(res.allPassed).toBe(true);
    }
  });

  it("refuses colliding rename targets with E_RENAME_COLLISION (P5.02)", async () => {
    const fx = await generateCollidingRenameFixture(31);
    await expect(
      buildPlan({
        vfs: fx.vfs,
        vcs: new FakeVcs({ isRepo: false }),
        cliOverrides: { from: fx.from, to: fx.to, presets: fx.presets },
      }),
    ).rejects.toThrow(/collides/i);
  });

  it("handles symlink loops safely without infinite recursion or escaping repo root (P5.02)", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "rebadge-loop-"));
    try {
      await fs.writeFile(path.join(tmp, "index.ts"), 'export const app = "Acme Cloud";\n');
      await fs.symlink(tmp, path.join(tmp, "loop-self"));
      const nodeFs = new NodeFileSystem(tmp);
      const plan = await buildPlan({
        vfs: nodeFs,
        vcs: new FakeVcs({ isRepo: false }),
        cliOverrides: { from: "Acme Cloud", to: "North Star" },
      });
      expect(plan.plan.summary.filesChanged).toBe(1);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("detects deliberate violations for every single invariant I1–I16 (P5.01)", async () => {
    const fx = await generateEncodingAndEolFixture(9);
    const before = await snapshotVfs(fx.vfs);
    const planRes = await buildPlan({
      vfs: fx.vfs,
      vcs: new FakeVcs({ isRepo: false }),
      cliOverrides: { from: fx.from, to: fx.to, presets: fx.presets },
    });

    // I1 failure: planning on un-rebranded tree is non-empty
    expect(checkI1Idempotence(planRes).passed).toBe(false);

    // I2 failure: mutated file differs from before
    const mutatedFs = new MemoryFileSystem({}, { root: "/mut" });
    await mutatedFs.writeBytesAtomic("src/windows-bom.ts", new TextEncoder().encode("different"));
    const mutatedSnap = await snapshotVfs(mutatedFs);
    expect(checkI2RoundTrip(before, mutatedSnap).passed).toBe(false);

    const firstOcc = planRes.occurrences.find(
      (o) => o.where.kind === "content" && o.where.file === "src/windows-bom.ts",
    );
    expect(firstOcc).toBeDefined();
    if (!firstOcc) return;

    // I3 failure: protected occurrence text deleted in after
    const fakeProtectPlan = {
      ...planRes,
      occurrences: [
        {
          ...firstOcc,
          decision: {
            action: "protect" as const,
            source: { kind: "policy-rule" as const, ref: "test" },
            reason: "test",
          },
        },
      ],
    };
    expect(checkI3ProtectedSpans(before, mutatedSnap, fakeProtectPlan).passed).toBe(false);

    // I4 failure: old brand still present in before
    const emptyPlan = { ...planRes, occurrences: [] };
    expect(
      checkI4NoStrayOldForms(before, planRes.resolvedConfig.from, new Set(), emptyPlan).passed,
    ).toBe(false);

    // I5 failure: mid-word edit
    const midWordFs = new MemoryFileSystem({}, { root: "/mid" });
    await midWordFs.writeBytesAtomic("a.ts", new TextEncoder().encode("foobarbaz"));
    const midSnap = await snapshotVfs(midWordFs);
    const badWordPlan = {
      ...planRes,
      plan: {
        ...planRes.plan,
        files: [
          {
            path: "a.ts",
            contentHash: "x",
            edits: [{ start: 3, end: 6, replacement: "qux", occurrenceId: "1" }],
          },
        ],
      },
    };
    expect(checkI5WordAlignment(midSnap, badWordPlan).passed).toBe(false);

    // I6 failure: kebab rewritten to PascalCase
    const badStyleOcc = {
      ...firstOcc,
      matched: { ...firstOcc.matched, style: "kebab" as const, replacement: "BadStyle" },
      decision: {
        action: "rewrite" as const,
        source: { kind: "policy-rule" as const, ref: "test" },
        reason: "t",
      },
    };
    expect(checkI6StylePreservation([badStyleOcc]).passed).toBe(false);

    // I7 failure: renamed file missing from after
    expect(checkI7PathConsistency(mutatedSnap, planRes).passed).toBe(false);

    // I8 failure: different file count
    expect(checkI8NoCollisions(before, mutatedSnap).passed).toBe(false);

    // I9 failure: binary missing/corrupted
    expect(checkI9BinaryIntact(before, mutatedSnap, planRes).passed).toBe(false);

    // I10 failure: encoding/EOL changed
    expect(checkI10EncodingEolMode(before, mutatedSnap, planRes).passed).toBe(false);

    // I11 failure: distinct plan hashes
    expect(checkI11Determinism("hash-a", "hash-b").passed).toBe(false);

    // I12 failure: undo mismatch
    expect(checkI12Undo(before, mutatedSnap).passed).toBe(false);

    // I13 failure: drift not rejected
    expect(checkI13DriftRefusal(false, true).passed).toBe(false);

    // I14 failure: lockfile modified
    const lockBeforeFs = new MemoryFileSystem({}, { root: "/lf" });
    await lockBeforeFs.writeBytesAtomic("pnpm-lock.yaml", new TextEncoder().encode("a: 1\n"));
    const lockAfterFs = new MemoryFileSystem({}, { root: "/lf2" });
    await lockAfterFs.writeBytesAtomic("pnpm-lock.yaml", new TextEncoder().encode("a: 2\n"));
    const lockPlan = await buildPlan({
      vfs: lockBeforeFs,
      vcs: new FakeVcs({ isRepo: false }),
      cliOverrides: { from: "Acme", to: "North", presets: ["node-monorepo"] },
    });
    expect(
      checkI14LockfilesUntouched(
        await snapshotVfs(lockBeforeFs),
        await snapshotVfs(lockAfterFs),
        lockPlan,
      ).passed,
    ).toBe(false);

    // I15 failure: fault not thrown
    expect(checkI15Atomicity(before, before, false).passed).toBe(false);

    // I16 failure: unexpected child spawn
    const spy = new SpyProcessPort();
    await spy.execFile("sh", ["-c", "echo hi"]);
    expect(checkI16NoCodeExecution(spy).passed).toBe(false);
  });

  it("classifies differential parity differences into improvement, config-gap, and bug (P5.04)", async () => {
    const refFs = new MemoryFileSystem({}, { root: "/ref" });
    const actFs = new MemoryFileSystem({}, { root: "/act" });
    const enc = new TextEncoder();

    await refFs.writeBytesAtomic("same.ts", enc.encode("export const x = 1;\n"));
    await actFs.writeBytesAtomic("same.ts", enc.encode("export const x = 1;\n"));
    await refFs.writeBytesAtomic("LICENSE", enc.encode("Copyright North Star\n"));
    await actFs.writeBytesAtomic("LICENSE", enc.encode("Copyright Acme Cloud\n"));
    await refFs.writeBytesAtomic("extra.ts", enc.encode("a\n"));
    await actFs.writeBytesAtomic("extra.ts", enc.encode("b\n"));

    const refSnap = await snapshotVfs(refFs);
    const actSnap = await snapshotVfs(actFs);

    const unclassified = compareParityTrees(refSnap, actSnap, [
      {
        path: "LICENSE",
        classification: "improvement",
        rationale: "rebadge preserves upstream copyright notices by default.",
      },
    ]);
    expect(unclassified.improvements).toBe(1);
    expect(unclassified.bugs).toBe(1);
    expect(unclassified.passed).toBe(false);

    const resolved = compareParityTrees(refSnap, actSnap, [
      {
        path: "LICENSE",
        classification: "improvement",
        rationale: "rebadge preserves upstream copyright notices by default.",
      },
      {
        path: "extra.ts",
        classification: "config-gap",
        rationale: "Requires custom alias rule in project config.",
      },
    ]);
    expect(resolved.bugs).toBe(0);
    expect(resolved.passed).toBe(true);

    // Permissive license enforcement check
    expect(() => assertPermissiveLicense("MIT", "ok")).not.toThrow();
    expect(() => assertPermissiveLicense("GPL-3.0", "bad")).toThrow(/non-permissive/i);
  });
});
