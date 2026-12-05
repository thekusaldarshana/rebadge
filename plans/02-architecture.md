---
title: Architecture
status: draft
updated: 2026-12-05
---

# Architecture

Back to [plan](plan.md). Decisions: [ADR-0001](decisions/ADR-0001-typescript-node.md),
[ADR-0003](decisions/ADR-0003-name-model-not-regex-list.md), [ADR-0004](decisions/ADR-0004-plan-artifact.md).

## Shape: functional core, imperative shell

```
                 ┌────────────────────────── cli / mcp (shells) ──────────────────────────┐
                 │  parse args · render · prompt · exit codes · JSON contracts · MCP tools │
                 └───────────────▲───────────────────────────────────────▲────────────────┘
                                 │                                       │
                         ┌───────┴───────┐                       ┌───────┴────────┐
                         │    engine     │  I/O: fs, git, spawn  │    adapters    │  ecosystem knowledge
                         │ inventory     │◄──────────────────────│ (data + typed  │  (node, electron,
                         │ scan · plan   │                       │  hooks)        │   expo, docker...)
                         │ apply · undo  │                       └───────▲────────┘
                         │ verify · sync │                               │
                         └───────▲───────┘                               │
                                 │ pure calls                            │ data
                         ┌───────┴───────┐                       ┌───────┴────────┐
                         │     core      │◄──────────────────────│    presets     │  policy catalogs
                         │ Name · tokens │                       │ (JSONC/YAML,   │  (protected paths,
                         │ matcher · occ.│                       │  schema-checked)│  advisories, roles)
                         │ policy · plan │                       └────────────────┘
                         └───────────────┘
```

## Packages (pnpm workspace, ESM, strict TypeScript)

| Package | Responsibility | May import | Must not |
| --- | --- | --- | --- |
| `@<scope>/core` | Pure domain: Name algebra, tokenizer, matcher, occurrences, clustering, policy evaluation, plan model, invariants (pure ones) | nothing runtime-specific | fs, path-of-OS, process, time, random, network, any filename/extension *literal list* |
| `@<scope>/presets` | Versioned data: policy catalogs, advisory catalog, adapter role maps; JSON Schemas | `core` types | logic |
| `@<scope>/engine` | I/O: virtual FS, git, inventory, scan orchestration, apply, ledger, verify, sync | `core`, `presets` | CLI concerns, rendering |
| `@<scope>/adapters` | Ecosystem adapters implementing the adapter interface | `core`, `engine` ports | direct `fs` (uses engine's VFS) |
| `@<scope>/cli` | Commands, TTY UX, report rendering, exit codes | all of the above | domain logic |
| `@<scope>/mcp` | MCP server over the same engine API | `engine`, `adapters` | duplicate logic |
| `@<scope>/testkit` | Invariant library, fixture builders, corpus runner, scorecards | `core`, `engine` | being imported by production packages |
| `docs/` | Docs site sources, cookbook | n/a | n/a |

The published surface is the CLI (`<tool>`), the library (`core` + `engine` programmatic API) and the MCP server.
Unscoped meta-package re-exports for `npx <tool>`; scope decided in [ADR-0002](decisions/ADR-0002-name.md).

Boundaries are **enforced by tooling** (task P0.08), not convention: import-boundary lint plus a "no knowledge
literals in core" check described in [12](12-engineering-standards.md#knowledge-lives-in-data).

## Ports (engine's I/O seams, all faked in tests)

- `FileSystem`: read/write bytes, stat, list, rename, atomic write, symlink-aware, case-sensitivity probe. Real, in-memory and overlay (dry-run) implementations.
- `Vcs`: `ls-files -z`, `status`, `mv`, `worktree`, `merge-base`, `commit`. Real (spawns `git` with argument arrays, never a shell) and fake.
- `Clock`, `Random`, `Env`: injected; only the shell constructs real ones.
- `Process`: spawn for oracle commands and lockfile regeneration (opt-in, explicit).
- `Reporter`: structured events out; CLI renders, MCP forwards, tests assert.

## Data flow (one run)

```
inventory ──► scan ──► classify ──► decide ──► plan ──► (review) ──► apply ──► verify ──► report
 (files)     (occ.)   (surface)    (policy)   (artifact)  (queue)    (txn)     (inv.)
   ▲                                  ▲           │                    │
   └──── adapters: file roles ────────┴ presets ──┴── advisories ───────┴── ledger
```

Details per stage in [05-engine-pipeline](05-engine-pipeline.md).

## Key architectural properties

1. **Determinism.** Output order is by (path, offset). No locale-dependent sort, no `Date.now()` in content hashes.
2. **Idempotence.** Planning on an already-rebranded tree yields an empty plan.
3. **Reversibility.** Every applied plan has an inverse recorded in the ledger (or relies on a clean git tree).
4. **Explainability.** Every decision carries a trace: which policy rule, which preset, which user decision.
5. **Streaming scale.** Scan is per-file and parallelisable; memory is bounded by the largest file, not the repo.
6. **Untrusted input.** Static analysis only; path traversal and symlink-escape guarded at the VFS.
7. **One engine, three shells.** CLI, MCP and library call the same functions with the same contracts.

## Performance budget (enforced in P5 benchmarks)

| Repo | Plan | Apply |
| --- | --- | --- |
| 3,000 files / 15k occurrences (High Spire size) | < 5 s | < 3 s |
| 30,000 files | < 30 s | < 20 s |
| Memory | < 500 MB | n/a |

## Open architecture questions

See [13](13-risks-and-open-questions.md): parser dependency policy for structured edits (JSONC/YAML/TOML),
worker pool vs single thread, plugin loading story for third-party adapters (v2).
