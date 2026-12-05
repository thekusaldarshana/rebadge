---
title: Vision and scope
status: active
updated: 2026-12-05
---

# Vision and scope

Back to [plan](plan.md).

## The problem, precisely

Cloned third-party software has its old brand woven into thousands of places that are *not* user-facing copy:

- package scopes (`@akeru/*`), module and class names (`AkeruMemoryRevision`), env vars (`AKERU_HOME`),
- file and folder names, CLI binaries, Docker image names, systemd units,
- bundle IDs (`dev.leodoes.akeru`), URL schemes, update feeds, signing-key names,
- runtime paths (`~/.akeru`), database names, storage keys,
- docs, prose, CI config.

At the same time some mentions of the old name **must not change**: licenses, attribution, upstream URLs, third-party
domains and IDs, changelog history. A blind find-and-replace destroys those; a hand-rolled regex list (what
`highspire/scripts/rebrand.mjs` is today) works for one repo but encodes its knowledge in code.

The pain recurs: T3 Code → Akeru Bot → High Spire were each done by hand, and more forks are coming.

## Vision

> `npx rebadge "Old Name" "New Name"` on a fresh clone shows, in seconds, exactly what would change, what would be
> protected, what needs a decision and what no tool can fix. `--apply` does it safely and reversibly. Months later,
> `rebadge sync` brings in upstream changes without losing the rebrand.

Four qualities define the product, in priority order:

1. **Trustworthy.** Deterministic, reversible, verifiable. Never silently rewrites something that looks external.
2. **Fast to value.** Zero-config first run; one question; under a minute on a 3k-file repo.
3. **Honest.** Surfaces what it cannot do (runtime state migration, signing identity, wordmark pixels) as structured advisories.
4. **Agent-native.** Everything an agent needs is machine-readable, paged, explainable and safe by default.

## In scope

- Content and path renaming driven by a [Name model](03-domain-model.md), not a regex list.
- Protect/rewrite/review decisions from declarative policy; decisions persist and accumulate.
- A reviewable, hash-anchored plan; transactional apply; undo; post-apply verification.
- Ecosystem adapters (node/pnpm monorepos, Electron, Expo/React Native first). See [06](06-ecosystem-adapters.md).
- Advisories/`doctor` for non-codemoddable consequences. See [07](07-advisories.md).
- Upstream sync workflow. See [08](08-upstream-sync.md).
- CLI, library API, JSON contracts, MCP server, agent skills. See [09](09-cli-and-dx.md), [10](10-agent-surface.md).
- A project-independent conformance and evaluation suite. See [11](11-testing-and-conformance.md).

## Out of scope (and why)

| Not doing | Why |
| --- | --- |
| Theming, design tokens, `brand.config.ts`, CSS variable injection | Solved well elsewhere; applies to apps *designed* for it, not cloned code. Building it would turn this into a vague "branding" tool. |
| Runtime multi-tenant branding | Different product (a SaaS feature, not a fork tool). |
| Redrawing logos / editing pixels | Advisory only: list binaries and SVGs that contain the old wordmark. |
| Legal/trademark advice | Advisory text only, clearly marked as not legal advice. |
| Rewriting *semantics* (lore, product voice) | Meaning is not a string. Out of reach for a codemod. |
| Executing target-repo code | The target is untrusted input. Static analysis only. |
| Migrating user data at runtime | Advisories and optional snippet generation; no data movers in v1. |

## Success metrics

Measured by the [evaluation harness](11-testing-and-conformance.md#evaluation-harness) on the corpus:

| Metric | v0.1 target |
| --- | --- |
| Time from clone to reviewed plan (3k files) | < 60 s wall, < 5 s engine time |
| Review items per 1,000 occurrences | < 5 after preset + decisions from a prior run |
| False-rewrite rate on golden corpus (rewrote something that should be protected) | 0 |
| False-protect rate (protected something that should be rewritten) | < 1% |
| Invariants violated across corpus | 0 |
| Parity with `rebrand.mjs` on Akeru → High Spire (modulo documented improvements) | 100% of intentional differences explained |
| Second-project effort (a repo the engine has never seen) | < 10 new decisions, 0 code changes |

## Who it is for

1. Kusal and agents working with him (forks of T3 Code family, future clones).
2. Open-source maintainers of private/community forks.
3. Agencies white-labelling an open-source engine under client names.

Demand outside (1) is **unproven**. Gate G2 exists so we only publish if (1) succeeded on a second codebase family
and the cost of supporting others is low. See [13](13-risks-and-open-questions.md).
