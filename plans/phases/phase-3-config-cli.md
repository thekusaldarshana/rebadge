---
title: Phase 3, Config, presets and CLI
status: done
updated: 2026-12-05
---

# Phase 3: Config, presets and CLI

Back to [plan](../plan.md). Design: [04-config-and-presets](../04-config-and-presets.md), [09-cli-and-dx](../09-cli-and-dx.md),
[ADR-0005](../decisions/ADR-0005-declarative-config-only.md).

**Goal:** a delightful, safe command line over the engine, with all policy and knowledge moved into validated data.

**Exit criteria:** on the High Spire-size fixture, `npx`-style one-liner shows the verdict in budget; `init → plan →
review → apply → verify` works end to end with JSON output for every step; no knowledge literals in `core`/`engine`
(CI check green); exit codes and error catalog documented.

## Tasks

- [x] P3.01 Choose schema library (ADR), define config/decisions/plan/report schemas; generate and publish JSON Schemas (2026-12-05)
  - depends: P2.06
  - Done when: schemas validate good/bad fixtures with precise JSON-pointer errors; editors get completion via `$schema`.

- [x] P3.02 Layered config resolution (defaults < presets < repo config < decisions < flags) with `explain` of each effective value (2026-12-05)
  - depends: P3.01
  - Done when: layering tests; unknown keys are errors; `config explain` prints provenance per value.

- [x] P3.03 Presets package and loader: `oss-attribution`, `node-monorepo` first; versioned, schema-validated, documented rationale per entry; local preset support (2026-12-05)
  - depends: P3.01
  - Done when: all knowledge listed in 04 ("What moves out of code") lives in presets; knowledge-literal CI check passes.

- [x] P3.04 Decisions file: read/write preserving comments and order, provenance, pattern targeting, stale detection (2026-12-05)
  - depends: P3.01, P1.09
  - Done when: decide→replan shrinks the queue; stale entries reported by `doctor`.

- [x] P3.05 CLI skeleton: argument parsing, global flags, exit codes, error catalog with remediation, message catalog (2026-12-05)
  - depends: P3.01
  - Done when: every error code documented and snapshot-tested; `NO_COLOR`/non-TTY behaviour tested.

- [x] P3.06 Old-brand detection and `init`: ranked evidence, one-question flow, config generation with comments (2026-12-05)
  - depends: P3.02, P3.05
  - Done when: correct detection on all corpus-style fixtures; ambiguous cases ask one clear question; no silent guess.

- [x] P3.07 `plan` command: summary-first report, `--format diff|json|md`, `--check`, `--out` (2026-12-05)
  - depends: P3.05, P2.06
  - Done when: reports match golden outputs; `--check` exit codes verified in CI recipes.

- [x] P3.08 Review workflow: TTY interactive UI; non-TTY `review list|show`, `decide` with templates; cluster explanations with confidence and consequences (2026-12-05)
  - depends: P3.04, P3.07
  - Done when: a scripted session resolves a fixture queue; explanations tested; tests use no sleeps.

- [x] P3.09 `apply`, `verify`, `undo` commands with the documented flags and exit codes (2026-12-05)
  - depends: P3.07, P2.08, P2.10
  - Done when: end-to-end CLI tests (including drift refusal and `--allow-open`) pass on all OSes.

- [x] P3.10 `explain` command (occurrence, cluster, path) rendering policy traces and layer provenance (2026-12-05)
  - depends: P3.02, P1.08
  - Done when: every decision source kind is explainable; golden tests.

- [x] P3.11 JSON output for every command per the contract in 10 (envelope, `next`, typed errors); schemas published per `kind` (2026-12-05)
  - depends: P3.09
  - Done when: contract tests validate all outputs against published schemas; compatibility test harness exists.

- [x] P3.12 DX pass: first-run experience, progress rules, docs quickstart draft; usability review against the checklist in 09 (2026-12-05)
  - depends: P3.09
  - Done when: a fresh agent session rebrands a fixture in ≤ 3 commands using only the README; findings logged and fixed.
