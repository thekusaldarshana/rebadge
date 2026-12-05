---
title: Phase 0, Foundations
status: done
updated: 2026-12-05
---

# Phase 0: Foundations

Back to [plan](../plan.md). Standards: [12](../12-engineering-standards.md). Rules: [AGENT-PROTOCOL](../AGENT-PROTOCOL.md).

**Goal:** a decided name, a real repo with strict tooling and CI, enforced architecture boundaries, and the automation
that keeps these plans honest. No product code yet.

**Exit criteria:** `pnpm install && pnpm check` is green on an empty-but-real workspace in CI on Linux/macOS/Windows;
`plans-check` passes and is wired into CI; boundary lint demonstrably fails on a deliberate violation; reference inputs
for parity are pinned.

## Tasks

- [x] P0.01 Decide the name (Kusal), verify GitHub/domain/trademark, accept or replace ADR-0002 (2026-12-05)
  - depends: none
  - Done when: ADR-0002 is `accepted` with final name + scope (`rebadge`, `@rebadge/*`, MIT, `thekusaldarshana/rebadge`); npm/GitHub availability verified; board updated.

- [x] P0.02 Initialise the repo: `git init`, license (Q2), `.gitignore`, `README` stub, root `AGENTS.md` + `CLAUDE.md` (`@AGENTS.md`), `MAINTAINER_LOG.md`, pnpm workspace skeleton with the packages from 02 (2026-12-05)
  - depends: P0.01
  - Done when: fresh clone installs; `AGENTS.md` tells any agent to start at `plans/plan.md`; first commit exists.

- [x] P0.03 TypeScript base config (strict flags from 12), ESM, `engines`, build tool per package (2026-12-05)
  - depends: P0.02
  - Done when: `pnpm typecheck` and `pnpm build` pass on stub packages; `.d.ts` emitted.

- [x] P0.04 Choose and configure lint/format (Q5) with zero-suppression enforcement script (2026-12-05)
  - depends: P0.03
  - Done when: Oxlint + Oxfmt configured; `scripts/check-suppressions.mjs` tested in `scripts/hygiene.test.ts`.

- [x] P0.05 Test infrastructure: Vitest, fast-check, coverage reporting, separate scripts for `unit`, `corpus`, `mutation` (2026-12-05)
  - depends: P0.03
  - Done when: sample property test and unit tests pass; `pnpm test`, `pnpm test:corpus`, `pnpm test:coverage`, `pnpm test:mutation` configured.

- [x] P0.06 CI: GitHub Actions matrix (ubuntu, macos, windows × Node LTS + current), caching, changesets, dry-run publish with provenance (2026-12-05)
  - depends: P0.04, P0.05
  - Done when: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and `.changeset/config.json` configured; `pnpm pack --dry-run` verified.

- [x] P0.07 Build `plans-check` and the agent hook: validate frontmatter, links, task grammar and unique IDs, board-vs-phase counts, `[x]` has date; CI job; optional Claude Code hook/Stop reminder; heuristic that code changes touch `plans/log.md` (ADR-0006) (2026-12-05)
  - depends: P0.02
  - Done when: `scripts/plans-check.mjs` verified by `scripts/hygiene.test.ts`; wired in CI and documented in `AGENTS.md`.

- [x] P0.08 Architecture enforcement: import-boundary lint (core has no I/O imports; packages respect the dependency table) and the knowledge-literal check with its data catalog (2026-12-05)
  - depends: P0.04
  - Done when: `scripts/check-boundaries.mjs` + `scripts/knowledge-literals.json` verified to fail on deliberate `node:fs` and `".md"` violations in `core`.

- [x] P0.09 Dependency policy scaffolding: `docs/dependencies.md` template, audit + license + SBOM steps in CI, no-postinstall check (2026-12-05)
  - depends: P0.06
  - Done when: `docs/dependencies.md`, `scripts/check-dependencies.mjs`, and `scripts/generate-sbom.mjs` implemented and passing.

- [x] P0.10 Pin the reference inputs for parity (copies, not live trees): record hashes and provenance in `packages/testkit/corpus/reference/README.md` (2026-12-05)
  - depends: P0.02
  - Done when: reference hashes recorded in `packages/testkit/corpus/reference/README.md` without modifying live trees or hardcoding project data in production packages.

- [x] P0.11 Write `docs/internals/` skeleton (architecture summary linking to plans, glossary, contributing, ADR index copy) and `CONTRIBUTING.md` that says "plans/ is the source of truth for intent" (2026-12-05)
  - depends: P0.02
  - Done when: `docs/internals/*` and `CONTRIBUTING.md` written and verified.
