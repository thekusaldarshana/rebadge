---
title: Glossary
status: active
updated: 2026-12-05
---

# Glossary

Back to [plan](plan.md). Use these words exactly; they appear in code, CLI output and docs.

| Term | Meaning |
| --- | --- |
| **Rebrand / rebadge** | Rename a product across a cloned codebase while keeping the engine unchanged. |
| **Old brand / new brand** | The name being replaced / the name replacing it. Each is a [Name](03-domain-model.md#name). |
| **Name** | An ordered list of words plus rules for how it is written in each style (display, Pascal, kebab, `UPPER_SNAKE`, joined, reverse-DNS...). |
| **Form** | One concrete spelling of a Name (`HighSpire`, `high-spire`, `HIGHSPIRE_`). |
| **Style** | The writing convention of a form: display, camel, pascal, kebab, snake, screaming, joined, dotted, path. |
| **Occurrence** | One place in the tree where an old-brand form appears (in content or in a path). |
| **Surface** | The kind of thing an occurrence is part of: identifier, env var, manifest field, bundle ID, URL, prose, legal text, filename, runtime-state path... See [03](03-domain-model.md#surfaces). |
| **Decision** | `rewrite`, `protect` or `review` for an occurrence or cluster, with provenance. |
| **Policy** | The ordered, declarative rules that produce decisions. Data, not code. |
| **Cluster** | Occurrences that share surface, form and normalised context, decided together. Has a stable ID. |
| **Protected span** | Text that must stay byte-identical (upstream URLs, licenses, attribution, third-party IDs). |
| **Review queue** | Clusters the policy could not decide. A human or agent resolves them; answers persist in the decisions file. |
| **Plan** | A deterministic, hash-anchored artifact listing every edit, rename, advisory and open review item. Produced by `plan`, consumed by `apply`. |
| **Ledger** | Record of applied plans, enough to `undo`. |
| **Adapter** | Ecosystem-specific knowledge (npm, Electron, Expo, Docker...) supplied as data plus small, typed hooks. |
| **Advisory** | A machine-readable warning about something a codemod cannot or should not do (runtime state, signing keys...). |
| **Preset** | Versioned bundle of policy data (protected paths, reference classifiers, adapter configs). |
| **Sync** | Re-applying a stored rebrand to a fresh upstream snapshot, then merging. |
| **Radar** | Detection of *new* external identifiers or unclassified clusters introduced by an upstream change. |
| **Conformance suite** | Project-independent invariants any rebrand run must satisfy. |
| **Oracle** | An optional project-specific command (typecheck, build, test) that must still pass after a rebrand. |
| **Scorecard** | The result of `evaluate` on one project: invariants, leftovers, queue size, time, oracle. |
| **Corpus** | Pinned real repositories used for nightly conformance and evaluation. |
| **Gate** | A go/no-go checkpoint between phases. |
