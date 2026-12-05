---
title: Phase 2, Engine and I/O
status: done
updated: 2026-12-05
---

# Phase 2: Engine and I/O (`packages/engine`)

Back to [plan](../plan.md). Design: [05-engine-pipeline](../05-engine-pipeline.md), [ADR-0004](../decisions/ADR-0004-plan-artifact.md).

**Goal:** from a directory on disk to a plan artifact to a transactionally applied, verifiable, undoable change.
Programmatic API only; no CLI polish yet.

**Exit criteria:** on a pinned fixture repo: `inventory → scan → plan → apply → verify → undo` works with byte-identical
undo; fault injection mid-apply leaves the tree untouched; plan determinism holds across OS in CI; budgets from 02 met on
a synthetic 3k-file repo.

## Tasks

- [x] P2.01 Ports and fakes: `FileSystem` (real, in-memory, overlay), `Vcs`, `Clock`, `Random`, `Env`, `Process`, `Reporter` (2026-12-05)
  - depends: P1.10
  - Done when: engine code compiles against ports only; fake FS supports fault injection and case-insensitive mode.

- [x] P2.02 Safe path handling in the VFS: root confinement, traversal and symlink-escape rejection, Windows reserved names/long paths, normalisation (2026-12-05)
  - depends: P2.01
  - Done when: adversarial path tests pass on all CI OSes.

- [x] P2.03 Inventory: git (`ls-files -z`) and filesystem-walk sources; file typing; encoding/BOM/EOL detection; content-sniffing binary detection with `.gitattributes`; generated/minified detection from preset data; limits (2026-12-05)
  - depends: P2.02
  - Done when: inventory of fixtures matches expected typing; non-UTF-8 files skipped with a reason, never corrupted.

- [x] P2.04 Scan orchestration: per-file matcher runs for content and path; bounded memory; decision on worker pool (benchmark-driven, ADR if non-trivial) (2026-12-05)
  - depends: P2.03
  - Done when: scan of the 3k-file synthetic repo within budget; results identical single-threaded vs pooled.

- [x] P2.05 Classify + decide stage wiring: roles/surfaces/policy/decisions-file/clusters over scanned occurrences (2026-12-05)
  - depends: P2.04
  - Done when: stage output on fixtures equals golden cluster summaries with traces.

- [x] P2.06 Plan artifact: canonical JSON, hashes, schema + JSON Schema export, `planHash`, deterministic ordering, drift anchors (2026-12-05)
  - depends: P2.05
  - Done when: plan hash identical across OS/runs/permuted inputs (I11); schema published; round-trip load/validate tested.

- [x] P2.07 Apply: preconditions, temp-write + atomic replace, hash re-verification, ordered renames (deepest first), case-only renames, mode/EOL/BOM preservation (2026-12-05)
  - depends: P2.06
  - Done when: invariants I8, I9, I10, I13 pass on fixtures; case-insensitive FS fixture passes.

- [x] P2.08 Ledger and undo (byte-identical restore incl. renames and modes); optional single commit with trailers (2026-12-05)
  - depends: P2.07
  - Done when: I12 passes on fixtures and the synthetic repo.

- [x] P2.09 Atomicity and fault injection: failure at every step of apply restores the original tree (2026-12-05)
  - depends: P2.07
  - Done when: I15 passes with injected faults at each write/rename.

- [x] P2.10 Verify stage: leftover scan, protected-span check, collision checks, idempotence probe; oracle runner via `Process` port (opt-in, timeouts, output capture) (2026-12-05)
  - depends: P2.07
  - Done when: I1, I3, I4 enforced by `verify`; oracle failures reported with captured output.

- [x] P2.11 Regenerate steps: declared in plan, executed only with explicit flag via `Process`; output captured (2026-12-05)
  - depends: P2.07
  - Done when: lockfile files are never text-edited (I14); regenerate runs against a stub package manager in tests.

- [x] P2.12 Programmatic API surface (`rebrand(options) → Report`) with typed errors and the `Reporter` event stream; performance benchmarks wired to CI thresholds (2026-12-05)
  - depends: P2.08, P2.10
  - Done when: library example in docs runs; budgets from 02 enforced; Patch Notes recorded for SIGNIFICANT modules.
