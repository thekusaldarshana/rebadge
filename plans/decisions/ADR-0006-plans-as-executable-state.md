---
title: Plans are executable state, linted in CI
status: accepted
updated: 2026-12-06
---

# ADR-0006: Plans are executable state, linted in CI

## Context
Requirement: any agent in any fresh session must be able to continue development by reading the plans, and agents must
keep the plans current. Prose-only plans rot; agents forget; nothing enforces the update.

## Decision
Treat `plans/` as structured state with a small, machine-checkable grammar:

- Frontmatter on every file (`title`, `status`, `updated`).
- Task lines: `- [ ]|[~]|[x]|[!] P<phase>.<nn> Title (...)` with `depends:` and `Done when:` lines.
- The status board in `plan.md` is derived: counts must equal the phase files.
- `plans-check` (task P0.07) validates links, unique IDs, grammar, board consistency, `[x]` entries have a date, and that
  a code change in a PR touches `plans/log.md` (heuristic). CI fails on drift. An optional agent hook (task P0.07)
  reminds agents to run it at session end.
- Repo root `AGENTS.md`/`CLAUDE.md` point every fresh session at `plans/plan.md`.

## Alternatives considered
- Trust agents to update prose: observed to drift.
- External tracker (issues/projects) only: loses offline/agent-readable continuity; Kusal asked for in-repo wiki plans.
  (Note: High Spire's AGENTS.md forbids committing plans *in that repo*; this repo is the opposite by design:
  the plans are the product's continuity record and live in `plans/`.)

## Consequences
- Small up-front tooling cost (P0.07); large continuity benefit.
- Plans become a maintained interface: reorganising them requires updating the checker.
