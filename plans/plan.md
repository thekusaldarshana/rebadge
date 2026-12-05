---
title: Rebadge master plan
status: active
updated: 2026-12-05
---

# Rebadge: master plan

> Working name: **rebadge** (proposed, see [ADR-0002](decisions/ADR-0002-name.md); not final until P0.01 is done).
> Every file in `plans/` is a node in a small wiki. This file is the index and the only entry point.

**One sentence.** A production-grade, agent-friendly CLI + library that rebrands a *cloned third-party codebase*
(rename a product across identifiers, paths, manifests, bundle IDs, docs) in seconds, keeps protected references
(upstream URLs, licenses, attribution) intact, warns about what no codemod can fix, and keeps the fork in sync with
upstream afterwards.

It is **not** a theming library (design tokens, `brand.config.ts`, multi-tenant runtime branding). See
[00-vision-and-scope](00-vision-and-scope.md) for why.

## Resuming work (read this first, every session)

1. Read [AGENT-PROTOCOL](AGENT-PROTOCOL.md). It is short and binding.
2. Read the **status board** below and the last 10 entries of [log](log.md).
3. Open the first phase that is not `done`. Pick the first unchecked task whose dependencies are met.
4. Do the work. Update the task checkbox, the phase file, this board and the log **in the same change** as the code.

## Status board

Statuses: `todo` · `active` · `blocked` · `done`. Progress is `done/total` tasks. Keep it honest; `plans-check`
(task P0.07) will recompute these numbers and fail CI on drift once it exists.

| Phase | Goal | Status | Progress |
| --- | --- | --- | --- |
| [P0 Foundations](phases/phase-0-foundations.md) | Name, repo, tooling, standards, CI, plan hygiene automation | done | 11/11 |
| [P1 Domain core](phases/phase-1-domain-core.md) | Pure model: names, tokenizer, matcher, occurrences, policy | done | 11/11 |
| [P2 Engine & I/O](phases/phase-2-engine-io.md) | Inventory, scan, plan artifact, transactional apply, undo, verify | done | 12/12 |
| [P3 Config, presets & CLI](phases/phase-3-config-cli.md) | Config schema, presets, `init`, review queue, reports | done | 12/12 |
| [P4 Adapters & advisories](phases/phase-4-adapters-advisories.md) | Ecosystem adapters, `doctor`, warnings catalog | done | 10/10 |
| [P5 Conformance & evaluation](phases/phase-5-conformance-evaluation.md) | Universal invariants, corpus, parity, scorecards. **Gate G1** | blocked | 10/11 |
| [P6 Upstream sync](phases/phase-6-upstream-sync.md) | `sync` workflow and new-identifier radar | done | 8/8 |
| [P7 Agent surface](phases/phase-7-agent-surface.md) | JSON contracts, MCP server, skills, agent evals | blocked | 9/10 |
| [P8 Hardening & release](phases/phase-8-hardening-release.md) | Docs, security review, perf, 0.1 release. **Gate G2** | active | 0/10 |

**Gates** are go/no-go checkpoints, not tasks. G1 (end of P5) decides whether the tool generalises beyond one
codebase family. G2 (end of P8) decides whether to publish it as open source. Criteria live in the phase files.

## Knowledge map

| Topic | File |
| --- | --- |
| Agent rules for working in this repo | [AGENT-PROTOCOL](AGENT-PROTOCOL.md) |
| Progress log (append-only, newest first) | [log](log.md) |
| Why this exists, scope, non-goals, success metrics | [00-vision-and-scope](00-vision-and-scope.md) |
| Evidence: existing tools, the two hand-written rebrands | [01-prior-art-and-evidence](01-prior-art-and-evidence.md) |
| Package layout and boundaries (functional core, imperative shell) | [02-architecture](02-architecture.md) |
| Names, tokens, occurrences, surfaces, policy, clusters | [03-domain-model](03-domain-model.md) |
| Config files, presets, decisions file, "no hardcoding" mechanics | [04-config-and-presets](04-config-and-presets.md) |
| The discover → plan → review → apply → verify pipeline | [05-engine-pipeline](05-engine-pipeline.md) |
| Ecosystem adapters (node, electron, expo, docker, ...) | [06-ecosystem-adapters](06-ecosystem-adapters.md) |
| Advisories / `doctor` (runtime state, bundle IDs, signing...) | [07-advisories](07-advisories.md) |
| Upstream sync design | [08-upstream-sync](08-upstream-sync.md) |
| CLI and developer experience | [09-cli-and-dx](09-cli-and-dx.md) |
| Agent-optimised surface: JSON, MCP, skills | [10-agent-surface](10-agent-surface.md) |
| Testing, invariants, corpus, evaluation harness | [11-testing-and-conformance](11-testing-and-conformance.md) |
| Engineering standards, definition of done | [12-engineering-standards](12-engineering-standards.md) |
| Risks and open questions | [13-risks-and-open-questions](13-risks-and-open-questions.md) |
| Terms | [glossary](glossary.md) |
| Decisions (ADRs) | [decisions/index](decisions/index.md) |

## Current state (keep to 5 lines)

- Phases 0–4 and 6 done; Phase 5 and Phase 7 technical deliverables complete (83/95 tasks done; P5.11 Gate G1 and P7.09 manual multi-harness eval held for Kusal).
- Phase 7 (`@rebadge/mcp` stdio server with 13 tools, 5 resources, 3 prompts; JSON contract v1 freeze; CLI review pagination + `--dry-run` decide + nearest-cluster suggestions; `skills/rebadge/`; `docs/agent-guide.md`; deterministic scripted-agent MCP evaluation 5/5 passed with 0 wrong decisions) verified (59/59 unit tests passing).
- Next action: **Phase 8 Hardening & Release (P8.01–P8.09)** — threat model & security docs, full user docs set, performance/SBOM/pack dry-run, end-to-end dogfood; hold P8.10 Gate G2 for Kusal.
