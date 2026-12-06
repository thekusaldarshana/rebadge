---
title: Plan artifact, apply only from a plan
status: accepted
updated: 2026-12-06
---

# ADR-0004: Plan artifact; apply only from a plan

## Context
A rebrand touches thousands of files. Reviewers (human or agent) need to see what will happen, in a form they can
inspect, diff, share, check in CI and trust. Direct "rewrite in place" scripts give no reviewable intermediate.

## Decision
Separate **planning** from **applying**.

1. **Canonical, hash-anchored artifact**: `plan` produces a deterministic, canonical-JSON (`serializePlanArtifact`),
   hash-anchored `PlanArtifact` (`planHash = sha256(canonicalJson(payload)).slice(0, 16)`) containing edits as character
   ranges against recorded SHA-256 content hashes, deepest-first renames, opt-in regenerate steps, open review cluster
   IDs, and advisories.
2. **Cryptographic integrity + drift refusal**: `apply` only consumes a `PlanArtifact` (either freshly built or loaded
   from `--plan <file>` via `loadPlanArtifact`), verifies that `plan.planHash` matches `computePlanHash(plan)`
   (`verifyPlanIntegrity`, rejecting tampered plan files with `E_PLAN_INVALID`), re-verifies every target file's SHA-256
   content hash (`E_PLAN_DRIFT`), and executes transactionally with a byte-identical undo ledger. See
   [05-engine-pipeline](../05-engine-pipeline.md).
3. **Diff before applying**: Git-compatible unified diffs and `--stat` summaries are rendered directly from either an
   in-memory plan (`computePlanDiff`) or a saved `PlanArtifact` (`computePlanDiffFromArtifact`), exposed via
   `rebadge diff [--plan <file>] [--stat]`, `rebadge plan --format diff`, `rebadge apply --diff` / `--dry-run`,
   interactive TTY pre-apply diff preview with `[y]es / [N]o / [d] full diff` confirmation, and the read-only
   `rebadge_diff` MCP tool.

## Alternatives considered
- **Direct apply with `--dry-run`**: dry-run output is not an executable contract; drift between dry-run and apply is
  possible.
- **Git patch as the artifact**: familiar, but cannot carry advisories/review items, renames of binaries, hashes of
  inputs, or regenerate steps; instead, git-compatible unified diffs are *rendered from* the plan (`rebadge diff`,
  `rebadge plan --format diff`, `rebadge apply --diff`).

## Consequences
- Reviewability, diff-before-apply safety, CI checks (`plan --check`), agent safety (apply needs a verified `planHash`),
  and byte-for-byte reproducibility.
- A plan format is a public contract → `schemaVersion`, compatibility tests, SIGNIFICANT changes need an ADR.
- Slightly more machinery than a script; justified by trust requirements.
