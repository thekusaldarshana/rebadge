---
title: Progress log
status: active
updated: 2026-12-06
---

# Progress log

Append-only, **newest first**. One entry per working session or significant change. Format:

```
## YYYY-MM-DD, <agent or person>, <tasks touched>
- What changed
- Decisions (link ADR)
- Surprises / discrepancies
- Next
```

Back to [plan](plan.md) · rules in [AGENT-PROTOCOL](AGENT-PROTOCOL.md).

---

## 2026-12-06, Antigravity, ADR-0004 acceptance + plan integrity verification + diff-before-apply

- Accepted [ADR-0004](decisions/ADR-0004-plan-artifact.md) (all 8 ADRs 0001–0008 now `accepted` in `plans/decisions/index.md`).
- Hardened the ADR-0004 PlanArtifact contract (`packages/engine/src/plan-artifact.ts`, wired into `plan.ts` and `apply.ts`):
  - Extracted `computePlanHash`, `verifyPlanIntegrity` (enforced inside `applyPlan` and `loadPlanArtifact` — rejects tampered/corrupted plan JSON artifacts with `E_PLAN_INVALID`), `serializePlanArtifact` (deterministic key-sorted canonical JSON), `loadPlanArtifact`, and `checkPlanDrift`.
- Upgraded unified diff rendering (`packages/engine/src/render.ts`):
  - Added structured `computePlanDiff` and `computePlanDiffFromArtifact` (renders git-compatible unified diffs and `--stat` summaries directly from either an in-memory plan or a saved ADR-0004 `PlanArtifact`, with accurate multi-line LCS hunk headers, `diff --git` + `rename from`/`rename to` headers, file path filtering, `maxLines` truncation, and per-file hash drift detection).
- Added diff-before-apply UX across CLI and MCP:
  - CLI (`packages/cli/src/diff-apply-commands.ts`, `args.ts`, `output.ts`, `commands.ts`, `index.ts`): added top-level `rebadge diff [--plan <file>] [--stat] [--path <file>] [--limit <n>]`, colorized diff/stat formatters, `rebadge apply --diff` and `rebadge apply --dry-run`, and interactive TTY pre-apply diff preview with `[y]es / [N]o / [d] full diff` confirmation (`--yes` / `--json` / non-TTY bypasses prompt).
  - MCP (`packages/mcp/src/discover-tools.ts`, `server.ts`): added read-only `rebadge_diff` tool (16 MCP tools total), canonical plan serialization on `rebadge_plan(savePlan: true)`, and `planPath` support on `rebadge_apply`.
- Next: verify full test suite, corpus, mutation, and CI green, then report back to Kusal.

## 2026-12-06, Antigravity, ADR acceptance + Aho-Corasick DFA upgrade + Possible Match Discovery

- Updated ADRs per Kusal's review:
  - Accepted [ADR-0001](decisions/ADR-0001-typescript-node.md) (recording Rust as planned future port target), [ADR-0003](decisions/ADR-0003-name-model-not-regex-list.md) (Aho-Corasick DFA + expanded styles + Possible Match Discovery), [ADR-0005](decisions/ADR-0005-declarative-config-only.md), [ADR-0006](decisions/ADR-0006-plans-as-executable-state.md), [ADR-0007](decisions/ADR-0007-zod-schema-library.md), and [ADR-0008](decisions/ADR-0008-format-preserving-parsers.md); kept [ADR-0004](decisions/ADR-0004-plan-artifact.md) `proposed` pending review.
- Upgraded `@rebadge/core` matcher (`packages/core/src/matcher.ts`, `packages/core/src/tokenizer.ts`) from Prefix Trie ($O(n \cdot L)$) to a **Compressed-Alphabet Leftmost-Longest Aho-Corasick DFA** with signed row-offset `Int32Array` transitions, single-lookup `rootAsciiTrans[0..127]` root skip, zero-allocation active candidate tracking, O(1) ASCII boundary bitmasks, and lazy line/col/UTF-8 cursor tracking:
  - Dense 10 MB (365k matches): `301.5 ms (33.2 MB/s)` → **178.7 ms (56.0 MB/s)** (1.69× faster).
  - Sparse 10 MB realistic codebase: **72.0 ms (139.0 MB/s)**.
  - Adversarial 200k overlapping prefix: **1.87 ms** (strict $O(n)$).
  - 3k-file repo plan: `606.0 ms` → **509.1 ms**, RSS `279.6 MB` → **217.7 MB**.
  - Verified exact equivalence against a naive leftmost-longest reference across 200 property-test runs.
- Added canonical mixed-case separator styles (`train` `Acme-Cloud`, `title-snake` `Acme_Cloud`, `title-dotted` `Acme.Cloud`, `title-path` `Acme/Cloud`) in `packages/core/src/name.ts`.
- Added **Possible Match Discovery** (`packages/core/src/discover.ts`) + comment-preserving `appendConfigOverrides` (`packages/engine/src/config.ts`) + CLI commands `rebadge discover [--accept] [--apply] [--kind ...]` and `rebadge override <add|list>` (`packages/cli/src/discover-command.ts`) + MCP tools `rebadge_discover` and `rebadge_override_add` (`packages/mcp/src/discover-tools.ts`, bringing MCP to 15 tools; extracted `session.ts` to keep `server.ts` well below the 800-line limit).
- Verification: `pnpm check` green (70/70 unit tests, 0 lint warnings/errors, 0 suppressions, all boundaries passing), `pnpm test:corpus` green (8/8 repos, 16/16 invariants), `pnpm test:mutation` 100% (6/6 killed).
- Next: push to private repo `thekusaldarshana/rebadge`, verify 8/8 CI matrix green, then await Kusal's go-ahead to test on his real projects (and ADR-0004 acceptance).

## 2026-12-05, Antigravity, P8.01–P8.09 (P8.10 Gate G2 held for Kusal)

- Completed Phase 8 Hardening, Documentation & Pre-release Dry-Run (`docs/`, `README.md`, `CHANGELOG.md`, `packages/rebadge/README.md`, `packages/cli/src/args.ts`, `packages/core/src/tokenizer.ts`, `packages/testkit/src/hardening.test.ts`, `evaluations/sbom.cdx.json`):
  - Authored full universal documentation set: `docs/security.md` (threat model & defenses), `docs/concepts.md`, `docs/cookbook.md` (7 ecosystems + upstream sync), `docs/errors.md` (all 23 `RebadgeErrorCode` anchors + exit codes 0–6), `docs/advisories.md` (all 17 `rebadge doctor` advisories), `docs/api-stability.md` (`0.x` stability levels, migration policy, Linux/macOS/Windows support matrix), `docs/release-checklist.md`, `CHANGELOG.md`, and polished root + package `README.md`.
  - Added `packages/testkit/src/hardening.test.ts` verifying path/symlink confinement, Windows reserved names, ReDoS rejection (`E_UNSAFE_REGEX`), ANSI escape sanitization, real-FS BOM/CRLF/mode preservation + byte-identical undo, and 100% doc-anchor coverage across all 23 error codes and 17 advisories (64/64 unit tests passing).
  - Verified performance budgets (`pnpm bench`: 26.4 MB/s matcher; 3k-file repo plan 827 ms, apply 46.7 ms, undo 3.4 ms, RSS 278.1 MB), corpus (8/8 ecosystems, 16/16 invariants, 0% false-rewrite/false-protect), mutation score (100%, 6/6 killed), CycloneDX 1.5 SBOM generation (`evaluations/sbom.cdx.json`), 7-package tarball pack dry-run, and full end-to-end CLI dogfood (`init` -> `doctor` exit 6 -> `doctor ack` -> `plan` -> `apply` -> `verify` -> `undo`).
- Surprises / discrepancies:
  - Dogfooding caught missing `--preset` singular alias in `args.ts`, missing `packages/rebadge/README.md` in tarball, `.rebadge/decisions.jsonc` path wording, and one stray comment example in `tokenizer.ts` — all fixed and verified.
- Decisions: held P8.10 (Gate G2 human publish/keep-private sign-off, GitHub remote creation/push, npm publishing) aside for Kusal alongside P5.11 and P7.09.
- Next: await Kusal's review and Gate G1/G2 decisions.

## 2026-12-05, Antigravity, P7.01–P7.08, P7.10 (P7.09 held for Kusal)

- Completed Phase 7 Agent Surface technical deliverables (`packages/presets/src/contract.test.ts`, `packages/cli/src/review-commands.ts`, `packages/mcp/`, `skills/rebadge/`, `docs/agent-guide.md`, `packages/testkit/src/agent-eval.test.ts`):
  - Frozen JSON Contract v1 with 7 compatibility tests ensuring all 6 published `packages/presets/schemas/*.schema.json` files stay in exact lockstep with Zod schemas and preserve v1 required fields.
  - Added token-cheap paging (`truncated`, `nextCursor`, `next` action), `--dry-run` decision preview, and `E_UNKNOWN_CLUSTER` with nearest-cluster suggestions in CLI (`review-commands.ts`) and MCP.
  - Built `@rebadge/mcp` stdio server exposing 13 annotated tools (`readOnlyHint`/`destructiveHint`/`idempotentHint`/`openWorldHint`), strict `resolveWithinRoot` repo-root sandboxing, mandatory `planHash` on `rebadge_apply`, explicit `needsHumanAdvisories` surfacing, 5 resources (`rebadge://config|decisions|plan|advisories|schemas/config`), and 3 prompts (`rebrand-repo`, `triage-review-queue`, `sync-upstream`), wired into `rebadge mcp`.
  - Authored universal agent skill pack (`skills/rebadge/SKILL.md` + `references/{judging-clusters,advisory-playbooks,ecosystems}.md`) and `docs/agent-guide.md`.
  - Built deterministic scripted-agent MCP evaluation (`packages/testkit/src/agent-eval.test.ts`), passing 5/5 corpus fixtures with 0 wrong decisions, 5 tool calls each, < 2.4k estimated tokens per repo, and 100% `needsHuman` advisory surfacing (`evaluations/agent-eval-summary.json`).
- Decisions: held P7.09 (manual multi-harness real-agent runs) aside for Kusal.
- Surprises / discrepancies: none.
- Next: Phase 8 Hardening & Release (`P8.01–P8.09`, holding `P8.10` Gate G2 for Kusal).

## 2026-12-05, Antigravity, P6.01–P6.08

- Completed Phase 6 Upstream Sync (`packages/engine/src/sync.ts`, `packages/engine/src/sync.test.ts`, `packages/cli/src/sync-command.ts`, `packages/cli/src/args.ts`, `packages/cli/src/commands.ts`):
  - Implemented sync state recovery from `.rebadge/sync-state.json` and pure git-history trailers (`Rebadge-Upstream`, `Rebadge-Upstream-Ref`, `Rebadge-Config`, `Rebadge-Plan`) across both HEAD and `rebadge/upstream-snapshot`.
  - Implemented `syncInit` (baseline snapshot + `-s ours` merge-base anchor), `syncStatus` (commits behind, force-push detection, config-drift detection), `syncRadar` (throwaway worktree diff ranking new high/medium/low external identifiers, new files, new advisories), `syncRun` (config-drift re-baseline commit, parent-chained deterministic snapshots, `--snapshot-only`, fork-overlap conflict hotspot classification without auto-resolve/push), and `syncAbort`.
  - Wired `rebadge sync init|status|radar|run|abort` into `@rebadge/cli` with `--ref`, `--branch`, `--snapshot-only`, and `--delete-branch`.
  - Verified full multi-snapshot replay, trailer-only recovery, radar detection, config-drift re-baseline, fork-overlap conflict classification, and abort cleanup on real temporary git repositories (`49/49` unit tests passing).
- Decisions: multi-hop partially rebranded fork chains remain modeled via protect rules in v1 (tracked in `plans/13-risks-and-open-questions.md`); real-history replay on live repos is never touched during automated runs.
- Next: Phase 7 Agent Surface (P7.01–P7.10).

## 2026-12-05, Antigravity, P5.01–P5.10 (P5.11 blocked on Gate G1 sign-off)

- Completed Phase 5 technical deliverables (`packages/testkit`, `scripts/run-mutation-check.mjs`, `evaluations/`):
  - Implemented pure universal invariant library I1–I16 (`packages/testkit/src/invariants.ts`) with both passing and deliberately-failing unit tests (`testkit.test.ts`).
  - Built seeded adversarial fixture generators (`generators.ts`: substring brands, common-word brands, CRLF/BOM/UTF-16/mode, case-only renames on case-insensitive FS, minified/generated skip, colliding renames, hostile filenames, symlink loops).
  - Created permissive-licensed 8-repo multi-ecosystem corpus (`packages/testkit/corpus/manifest.jsonc`, `corpus.ts`, `corpus.corpus.test.ts`: pnpm monorepo, Next.js, Vite+React, Electron, Expo, Python CLI, Rust Cargo, common-word brand) with ground-truth labels (16/16 invariants pass, 0% false-rewrite, 0% false-protect; scorecards written to `evaluations/corpus-summary.{json,md}`).
  - Built universal differential parity classifier (`parity.ts`) and semantic mutation testing runner (`scripts/run-mutation-check.mjs`, 100% score: 6/6 mutants killed, report in `docs/internals/mutation-report.md`).
- Decisions: held P5.11 (Gate G1 sign-off) aside for Kusal review.
- Surprises / discrepancies: mutation testing exposed a missing backreference ReDoS test in `core.test.ts`; added test and killed all 6/6 mutants.
- Next: Phase 6 Upstream Sync (`packages/engine/src/sync.ts`, P6.01–P6.08).

## 2026-12-05, Antigravity, P4.01–P4.10

- Completed Phase 4 Ecosystem Adapters & Advisories (`packages/adapters`, `packages/engine/src/advisory-engine.ts`, `packages/cli`):
  - Implemented all five VFS-only adapters: `node` (manifest fields, workspace scope consistency, external dep review, author protection, lockfile freshness check), `electron` (`appId`/`productName`/`artifactName`/`protocols`/`publish`, `bundle-identity`/`url-scheme`/`update-feed-and-signing` signals), `expo` (`app.json`, `eas.json` external `projectId` protection, native manifest surface hints), `docker` (Dockerfile & docker-compose YAML with external registry image review), and `github-actions` (`${{ secrets.* }}`/`${{ vars.* }}` strict review routing + `ci-secrets-and-vars` signals).
  - Wired `ALL_ADAPTERS` by default into `@rebadge/cli`, enabled configless `rebadge doctor` with brand surface map and adapter detections, and ensured SVG wordmarks are both rewritten and flagged under `binary-brand-assets` plus `generated-files` and `license-and-attribution` advisories.
  - Added 6 new adapter & configless `doctor` tests (42/42 tests passing).
- Decisions: uses `jsonc-parser` and `yaml` AST/offset ranges per [ADR-0008](decisions/ADR-0008-format-preserving-parsers.md).
- Surprises / discrepancies: none.
- Next: Phase 5 Conformance & Evaluation (`packages/testkit`, P5.01–P5.11).

## 2026-12-05, Antigravity, P3.01–P3.12

- Completed Phase 3 Config, Presets & CLI (`packages/cli`, `packages/rebadge`, `packages/presets/schemas`):
  - Published static draft-2020-12 JSON Schemas (`packages/presets/schemas/*.schema.json`) via `scripts/generate-schemas.mjs`.
  - Authored [ADR-0007](decisions/ADR-0007-zod-schema-library.md) (Zod v4) and [ADR-0008](decisions/ADR-0008-format-preserving-parsers.md) (`jsonc-parser` + `yaml`), marked `proposed` for Kusal's acceptance.
  - Built full `@rebadge/cli` (`args.ts`, `output.ts`, `commands.ts`, `index.ts`, `bin.ts`) and wired `packages/rebadge/src/bin.ts`: zero-config `rebadge "<Old>" "<New>"`, `init`, `scan`, `doctor [ack]`, `plan` (`--format diff|json|md`, `--check`, `--out`), `review [list|show]` with pagination, `decide`, `apply`, `verify`, `undo`, `explain`, `config explain`, `evaluate`, `schema`, `agent-docs`.
  - Stable exit codes 0–6, v1 JSON envelope contract validated against `JsonEnvelopeSchema`, `NO_COLOR`/non-TTY hygiene, terminal text sanitization, `next:` hints on every command.
- Verified: `pnpm check` green (36/36 tests passing in 495 ms, `node packages/rebadge/dist/bin.js --version` ok).
- Next: Phase 4 Adapters & Advisories (`packages/adapters`, P4.01–P4.10).

## 2026-12-05, Antigravity, P2.01–P2.12

- Completed Phase 2 Engine & I/O (`packages/engine`) plus data catalogs and Zod v4 schemas in `packages/presets`:
  - Ports & fakes (`ports.ts`, `path-safety.ts`, `vfs.ts`, `vcs.ts`): `NodeFileSystem` (root confinement, symlink escape rejection, atomic writes), `MemoryFileSystem` (fault injection + case-insensitive simulation), `OverlayFileSystem` (copy-on-write), `GitVcs` (args-array only, never shell), `FakeVcs`, `NodeProcessPort`, clocks, reporters.
  - Inventory (`inventory.ts`): git `ls-files -z` / walk, `.gitattributes`, binary sniffing, UTF-8/UTF-8-BOM/UTF-16LE/UTF-16BE/CRLF detection, generated/minified/lockfile classification, limits.
  - Config & advisories (`config.ts`, `advisory-engine.ts`): JSONC parsing & comment-preserving editing via `jsonc-parser`, automatic old-brand detection, 17-entry advisory evaluation with acknowledgements.
  - Pipeline (`plan.ts`, `render.ts`, `apply.ts`, `verify.ts`, `evaluate.ts`, `index.ts`): deterministic `PlanArtifact`, unified diff & markdown renderers, transactional apply with drift checks (I13), BOM/EOL/UTF-16/mode preservation (I8), deepest-first + case-safe renames (I9), full fault-injection rollback (I15), byte-identical undo ledger (I12), opt-in regenerate (I14) and oracle runner, non-destructive overlay `evaluateRepo`, and programmatic `rebrand()` API.
- Decisions: single-threaded deterministic engine beats 3k-file budget by ~3.7× (540.1 ms vs 2,000 ms), so no worker pool is needed; added `rebadge.jsonc` and `rebadge.plan.json` to `BASE_PRESET.ignoreGlobs` so rebadge never rewrites its own config.
- Verified: `pnpm check && pnpm bench` green (32/32 tests, 0 lint warnings, 3k-file plan 540.1 ms, apply 32.8 ms, undo 2.7 ms, RSS 216.1 MB).
- Next: Phase 3 Config, Presets & CLI (`packages/cli`, `packages/rebadge`, P3.01–P3.12).

## 2026-12-05, Antigravity, P1.01–P1.11

- Completed Phase 1 Domain core (`packages/core`): pure SHA-256 & canonical JSON (`hash.ts`), typed errors & exit codes (`errors.ts`), ReDoS-safe glob matcher (`glob.ts`), Unicode lossless identifier tokenizer (`tokenizer.ts`), Name model & forms (`name.ts`), leftmost-longest word-aligned Trie matcher with single-word style disambiguation (`matcher.ts`), style-preserving substitution & self-overlap detection (`substitute.ts`), Occurrence model (`occurrence.ts`), O(1)-window ReDoS-safe syntactic context classifiers (`classifier.ts`), data-driven surface catalog assignment (`surface.ts`), specificity policy engine with overlap lint & ReDoS validation (`policy.ts`), clustering & durable decision matching (`cluster.ts`), and `rewriteText` façade + pure invariant checks (`rewrite.ts`).
- Decisions: zero-dependency first-code-unit Trie matcher achieves 42.4 MB/s (235.7 ms on 10 MB text), avoiding any third-party automaton dependency (recorded in `docs/internals/benchmarks.md`). Disabled `unicorn/no-thenable` in `.oxlintrc.json` for the declarative `{ when, then }` policy rule DSL.
- Verified: `pnpm check && pnpm bench` green (20/20 unit + fast-check property tests, 0 lint warnings, pure-core boundary check green).
- Next: Phase 2 Engine & I/O (`packages/engine`, P2.01–P2.12).

## 2026-12-05, Antigravity, P0.01–P0.11

- Completed Phase 0 Foundations: finalized name `rebadge` (MIT, personal GitHub `thekusaldarshana/rebadge`, `@rebadge/*` + `rebadge`), initialized git repo, pnpm workspace (8 packages), strict TypeScript + tsdown build, Oxlint + Oxfmt, Vitest + fast-check, CI/release workflows, `plans-check`, zero-suppression checker, architecture boundary & knowledge-literal checker, dependency policy checker + SBOM generator, reference metadata, and internals docs.
- Decisions: accepted [ADR-0002](decisions/ADR-0002-name.md); resolved Q1–Q5 in [13-risks-and-open-questions](13-risks-and-open-questions.md).
- Verified: `pnpm check` passes cleanly (0 lint warnings, 0 errors, all 8 packages build, hygiene + property tests pass).
- Next: Phase 1 Domain core (`packages/core`, P1.01–P1.11).

## 2026-12-05, Claude (planning session), no tasks yet

- Wrote the full plan set: vision, architecture, domain model, engine, adapters, advisories, sync, CLI/DX, agent
  surface, testing, standards, risks, 9 phases, 6 ADRs (all `proposed`).
- Evidence gathered: web search found no generic fork-rebrand tool (closest: `rename_project` for Python templates,
  `change_project_name` for Flutter, RN white-label packages, Kilo Code's bespoke pre-merge codemods). See
  [01-prior-art-and-evidence](01-prior-art-and-evidence.md).
- npm name check (2026-12-05): `rebrand` and `mask` are taken. Free: `rebadge`, `forkshift`, `reforge`,
  `rebrandjs`, `rebaptize`, `sigil`, `rebrandkit`, `rebrand-kit`, `brandswap`, `forkbrand`. Recommendation: `rebadge`.
- Discrepancy noted: `highspire/docs/high-spire/rebrand.md` says T3CODE_* and `~/.t3` are deliberately left alone,
  so High Spire is only partly rebranded from T3 Code. Relevant to the "protect vs rewrite" policy design.
- Next: P0.01 (Kusal decides the name).
