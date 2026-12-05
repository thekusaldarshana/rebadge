---
title: Phase 1, Domain core
status: done
updated: 2026-12-05
---

# Phase 1: Domain core (`packages/core`, pure)

Back to [plan](../plan.md). Design: [03-domain-model](../03-domain-model.md), [ADR-0003](../decisions/ADR-0003-name-model-not-regex-list.md).

**Goal:** the entire rebrand *logic* as pure, heavily property-tested functions. No filesystem, no git, no CLI.

**Exit criteria:** property tests prove the invariants listed in 03 ("Invariants the model guarantees"); an in-memory
`rewriteText(text, config) → { output, occurrences }` works on adversarial texts; benchmark baseline recorded;
boundary lint confirms `core` is I/O-free.

## Tasks

- [x] P1.01 Identifier tokenizer: split words and capture style signature; Unicode-aware, locale-independent (2026-12-05)
  - depends: P0.05, P0.08
  - Done when: `packages/core/src/tokenizer.ts` round-trips every sampled identifier (300 fast-check runs) including Unicode, acronyms, digits, and separators.

- [x] P1.02 Name model and forms: `Name`, aliases (many-to-one), derived forms with overrides, validation (empty/duplicate/collision) (2026-12-05)
  - depends: P1.01
  - Done when: `packages/core/src/name.ts` derives all 14 styles, handles many-to-one aliases and extras, and throws typed `RebadgeError` on invalid inputs.

- [x] P1.03 Matcher: compile old-brand forms into one leftmost-longest automaton; word-aligned boundary acceptance per style (2026-12-05)
  - depends: P1.02
  - Done when: `packages/core/src/matcher.ts` guarantees word alignment (200 fast-check runs) and handles common-word brands, prefixes/infixes, scopes, env vars, and single-word style disambiguation.

- [x] P1.04 Style-preserving substitution and overrides keyed by exact old form; self-overlap detection (new contains old) (2026-12-05)
  - depends: P1.03
  - Done when: `packages/core/src/substitute.ts` preserves style across all forms, supports exact overrides, and detects self-overlap with single-pass guarantee.

- [x] P1.05 Occurrence model with stable IDs; location types for content and path (2026-12-05)
  - depends: P1.03
  - Done when: `packages/core/src/occurrence.ts` produces deterministic SHA-256 `occ_*` IDs across runs and permutations.

- [x] P1.06 Context classifiers (roles): identifier, string, comment, prose, url-host/path, email, package-spec, path-segment, key/value; unknown stays unknown (2026-12-05)
  - depends: P1.05
  - Done when: `packages/core/src/classifier.ts` passes table-driven tests, sanitizes terminal control chars, and handles pathological 100k-char inputs in < 100 ms.

- [x] P1.07 Surface assignment from role + file kind + adapter hints (interface only; adapters come in P4); surface catalogue loaded from data (2026-12-05)
  - depends: P1.06
  - Done when: `packages/core/src/surface.ts` assigns surfaces purely from data catalogs; `check-boundaries` confirms 0 knowledge literals in `core`.

- [x] P1.08 Policy engine: rule schema, specificity ordering, ambiguity lint, evaluation returning decision + trace; reference-like contexts default to review/protect (2026-12-05)
  - depends: P1.07
  - Done when: `packages/core/src/policy.ts` evaluates rules with full traces, flags overlapping equal-specificity rules, rejects ReDoS patterns, and never auto-rewrites reference-like contexts.

- [x] P1.09 Clustering with stable IDs and decision targeting by pattern (cluster-level and pattern-level decisions) (2026-12-05)
  - depends: P1.08
  - Done when: `packages/core/src/cluster.ts` groups occurrences into stable `c_*` clusters, survives offset shifts and file moves, detects stale decisions, and builds confidence/consequence explanations.

- [x] P1.10 `rewriteText` façade and invariant library v1 (I1, I2, I3, I5, I6, I11 on pure text) (2026-12-05)
  - depends: P1.04, P1.09
  - Done when: `packages/core/src/rewrite.ts` and `core.test.ts` prove I1, I2, I3, I5, I6, I11 via fast-check.

- [x] P1.11 Benchmark baseline for the matcher (throughput on 10 MB synthetic text, many aliases) and decision on automaton vs trie implementation (2026-12-05)
  - depends: P1.03
  - Done when: `scripts/run-benchmarks.mjs` runs at 235.7 ms (42.4 MB/s) on 10 MB text (< 1,500 ms budget); recorded in `docs/internals/benchmarks.md`.
