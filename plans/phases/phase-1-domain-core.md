---
title: Phase 1, Domain core
status: todo
updated: 2026-12-05
---

# Phase 1: Domain core (`packages/core`, pure)

Back to [plan](../plan.md). Design: [03-domain-model](../03-domain-model.md), [ADR-0003](../decisions/ADR-0003-name-model-not-regex-list.md).

**Goal:** the entire rebrand *logic* as pure, heavily property-tested functions. No filesystem, no git, no CLI.

**Exit criteria:** property tests prove the invariants listed in 03 ("Invariants the model guarantees"); an in-memory
`rewriteText(text, config) → { output, occurrences }` works on adversarial texts; benchmark baseline recorded;
boundary lint confirms `core` is I/O-free; each module has a Patch Note and Kusal's restatement in `MAINTAINER_LOG.md`.

## Tasks

- [ ] P1.01 Identifier tokenizer: split words and capture style signature; Unicode-aware, locale-independent
  - depends: P0.05, P0.08
  - Done when: round-trips every sampled identifier (`join(split(x)) = x`); property tests across casing/separator/digit mixes; non-ASCII cases covered.

- [ ] P1.02 Name model and forms: `Name`, aliases (many-to-one), derived forms with overrides, validation (empty/duplicate/collision)
  - depends: P1.01
  - Done when: `forms(Name)` matches the table in 03 for `akeru`, `Akeru Bot`, `high spire`/`highspire`; invalid names produce typed errors.

- [ ] P1.03 Matcher: compile old-brand forms into one leftmost-longest automaton; word-aligned boundary acceptance per style
  - depends: P1.02
  - Done when: no match mid-word (property); `mask`/`masked`, `akeru`/`makeruns`, `AkeruMemoryRevision`, `AKERU_HOME`, `@akeru/pkg`, `akeru-bot` all behave as specified in tests.

- [ ] P1.04 Style-preserving substitution and overrides keyed by exact old form; self-overlap detection (new contains old)
  - depends: P1.03
  - Done when: style preserved for all styles (property); `akeruFeedbackUi` override works; `Akeru → AkeruPro` handled with single-pass guarantee and a collision warning.

- [ ] P1.05 Occurrence model with stable IDs; location types for content and path
  - depends: P1.03
  - Done when: IDs stable across runs and input permutations; serialises to the plan schema fragment.

- [ ] P1.06 Context classifiers (roles): identifier, string, comment, prose, url-host/path, email, package-spec, path-segment, key/value; unknown stays unknown
  - depends: P1.05
  - Done when: table-driven tests with real-world snippets; no classifier throws on malformed input; ReDoS-safe (tested with pathological inputs).

- [ ] P1.07 Surface assignment from role + file kind + adapter hints (interface only; adapters come in P4); surface catalogue loaded from data
  - depends: P1.06
  - Done when: surfaces come from a data catalogue fixture, not code switches (verified by knowledge-literal check).

- [ ] P1.08 Policy engine: rule schema, specificity ordering, ambiguity lint, evaluation returning decision + trace; reference-like contexts default to review/protect
  - depends: P1.07
  - Done when: rule fixtures reproduce decisions with traces; overlapping equal-specificity rules flagged; golden tests for the default reference-like behaviour.

- [ ] P1.09 Clustering with stable IDs and decision targeting by pattern (cluster-level and pattern-level decisions)
  - depends: P1.08
  - Done when: decisions survive offset changes and file moves (property); stale detection function exists and is tested.

- [ ] P1.10 `rewriteText` façade and invariant library v1 in `testkit` (I1, I2, I3, I5, I6, I11 on pure text/trees)
  - depends: P1.04, P1.09
  - Done when: invariants run in CI against generated and adversarial texts; failure output includes a minimal shrunk counterexample.

- [ ] P1.11 Benchmark baseline for the matcher (throughput on 10 MB synthetic text, many aliases) and decision on automaton vs trie implementation (ADR if a dependency is chosen)
  - depends: P1.03
  - Done when: numbers recorded in `docs/internals/benchmarks.md`; a regression threshold is enforced in CI.
