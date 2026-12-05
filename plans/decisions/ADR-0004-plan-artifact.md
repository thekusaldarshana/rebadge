---
title: Plan artifact, apply only from a plan
status: proposed
updated: 2026-12-05
---

# ADR-0004: Plan artifact; apply only from a plan

## Context
A rebrand touches thousands of files. Reviewers (human or agent) need to see what will happen, in a form they can
inspect, share, check in CI and trust. Direct "rewrite in place" scripts give no reviewable intermediate.

## Decision
Separate **planning** from **applying**. `plan` produces a deterministic, canonical-JSON, hash-anchored artifact
(edits as byte ranges against recorded content hashes; renames; regenerate steps; open review items; advisories).
`apply` only consumes a plan, re-verifies hashes, and executes transactionally with a ledger for undo. See
[05-engine-pipeline](../05-engine-pipeline.md).

## Alternatives considered
- **Direct apply with `--dry-run`**: dry-run output is not an executable contract; drift between dry-run and apply is
  possible.
- **Git patch as the artifact**: familiar, but cannot carry advisories/review items, renames of binaries, hashes of
  inputs, or regenerate steps; can be *rendered from* the plan (`plan --format diff`).

## Consequences
- Reviewability, CI checks (`plan --check`), agent safety (apply needs a plan hash), reproducibility.
- A plan format is a public contract → `schemaVersion`, compatibility tests, SIGNIFICANT changes need an ADR.
- Slightly more machinery than a script; justified by trust requirements.
