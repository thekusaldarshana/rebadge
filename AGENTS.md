# rebadge

A universal, open-source, production-grade CLI + library + MCP server that rebrands cloned third-party codebases and
keeps forks in sync with upstream. Development is plan-driven.

## Start here, every session

1. Read `plans/plan.md` (index, status board, current state).
2. Read `plans/AGENT-PROTOCOL.md` (binding rules, including how and when to update the plans).
3. Read the newest entries of `plans/log.md`.
4. Pick the first unchecked task in the first non-done phase whose dependencies are met.

`plans/` is the source of truth for intent and progress. Update it in the same change as the code (task checkbox, board,
log, "Current state"). Run `pnpm plans:check` (and `pnpm check`) before every commit.

## End-of-session hook

Before finishing any session or commit:
```bash
pnpm plans:check && pnpm check:suppressions && pnpm check:boundaries && pnpm check:deps
```
Optional Claude Code Stop hook reminder: configure a Stop hook invoking `pnpm plans:check` to prevent plan drift.

## Non-negotiables (details in `plans/12-engineering-standards.md`)

- **Universal OSS first:** never hardcode rules, names, or paths specific to any single project.
- **Knowledge lives in data:** presets/config hold lists, patterns, roles, and advisories — never hardcoded in logic.
- **`packages/core` is pure:** no filesystem, network, clock, or environment imports.
- **The target repo is untrusted input:** never execute, import, or `eval` anything from it.
- **No suppressions:** no `any`, `@ts-ignore`, `@ts-expect-error`, or lint-disable comments. Files under 800 lines.
- Follow Kusal's Maintainer Protocol (global CLAUDE.md) unless explicitly skipped for a session.
- Never run the engine against live working trees; use copies.
- Never publish to npm, push, or open PRs without Kusal's explicit approval.
