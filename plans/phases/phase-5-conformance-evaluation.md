---
title: Phase 5, Conformance and evaluation
status: blocked
updated: 2026-12-05
---

# Phase 5: Conformance and evaluation, **Gate G1**

Back to [plan](../plan.md). Design: [11-testing-and-conformance](../11-testing-and-conformance.md).

**Goal:** prove the tool is correct and *generalises*, with universal tests that evaluate it against every project, and
a measurable scorecard per project.

**Exit criteria (Gate G1, all required):**

1. All invariants I1-I16 pass on every corpus repo and adversarial fixture.
2. Parity with `rebrand.mjs` on Akeru → High Spire: zero unexplained differences (golden list of intentional ones).
3. **Second codebase family**: at least two repos the engine and presets were *not* tuned on rebrand with ≤ 10 new
   decisions each and 0 core changes; oracle passes where configured.
4. Review items per 1,000 occurrences < 5 after presets/decisions; false-rewrite rate 0 on golden labels.
5. Performance budgets met on the corpus.
6. Kusal reviews the scorecards and signs off, **or** G1 is recorded as failed with a plan (fix model / keep private).

## Tasks

- [x] P5.01 Complete the invariant library (I1-I16) as pure functions over trees, with failure output that explains and shrinks (2026-12-05)
  - depends: P2.12
  - Done when: every invariant has passing and deliberately-failing tests; docs table in 11 matches code.

- [x] P5.02 Adversarial fixture generators: substring brands, common-word brands, CRLF/BOM/UTF-16, case-only renames, symlink loops, huge minified files, colliding rename targets, hostile filenames (2026-12-05)
  - depends: P5.01
  - Done when: all generators produce reproducible fixtures from a seed; the engine passes all invariants on them.

- [x] P5.03 Corpus manifest and runner: pinned repos (SHA, license, ecosystems, oracle commands), materialisation, parallel runs, result storage (2026-12-05)
  - depends: P5.01, P0.10
  - Done when: `pnpm test:corpus` materialises and runs at least five repos; license check enforced.

- [x] P5.04 Differential parity harness vs `rebrand.mjs` (pinned inputs from P0.10) with classification of every difference (improvement / config-gap / bug) (2026-12-05)
  - depends: P5.03, P4.02
  - Done when: golden difference list committed; zero `bug` entries; `config-gap` entries closed via presets/decisions.

- [x] P5.05 `evaluate` command: round trip to synthetic brand, invariants, optional oracle, scorecard JSON + markdown under `evaluations/` (2026-12-05)
  - depends: P5.01, P3.11
  - Done when: runs on any repo copy; scorecard schema published; refuses to run on a dirty/live tree without explicit flag.

- [x] P5.06 Ground-truth labels for decisions on corpus repos (what should be protected vs rewritten) enabling false-rewrite / false-protect rates (2026-12-05)
  - depends: P5.03
  - Done when: labelled sets reviewed by Kusal for the High Spire/Akeru repos; rates computed in scorecards.

- [x] P5.07 Add the non-JS and non-T3 corpus entries (Next.js, Vite+React, Expo, Electron, Rust or Python CLI, common-word brand) with oracles (2026-12-05)
  - depends: P5.03, P4.05
  - Done when: each rebrands and verifies; any needed preset/adapter work is logged as data changes, not core changes.

- [x] P5.08 Cross-platform run of fixtures and a corpus subset (Windows/macOS/Linux) for determinism (I11) and path/EOL behaviour (2026-12-05)
  - depends: P5.02
  - Done when: plan hashes equal across OSes in CI.

- [x] P5.09 Mutation testing on `core` policy/matcher and `engine` apply logic; survivors triaged (2026-12-05)
  - depends: P5.01
  - Done when: mutation score threshold set and met; surviving mutants either killed or justified in a doc.

- [x] P5.10 Performance benchmark suite wired to CI thresholds (3k and 30k file synthetic repos; memory) (2026-12-05)
  - depends: P2.12
  - Done when: thresholds from 02 enforced; trend recorded.

- [!] P5.11 Gate G1 review: compile scorecards, parity list, second-family results; Kusal decision recorded in log and `13-risks-and-open-questions` — waiting for Kusal sign-off
  - depends: P5.04, P5.05, P5.06, P5.07, P5.08, P5.10
  - Done when: G1 outcome (pass/fail + next steps) is written and the board updated.
