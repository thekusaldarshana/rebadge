---
title: Testing, conformance and evaluation
status: draft
updated: 2026-12-05
---

# Testing, conformance and evaluation

Back to [plan](plan.md). Requirement from Kusal: tests that can **evaluate the tool against every project**, and they
must be **universal** (project-independent).

## Test pyramid

| Layer | What | Tooling (decided in P0) |
| --- | --- | --- |
| Unit | Pure `core` functions: tokenizer, forms, matcher, policy | Vitest |
| Property-based | Generated identifiers/texts; the model's guarantees | fast-check |
| Golden/snapshot | Small fixtures per adapter and per surface, expected outputs reviewed in PRs | Vitest snapshots, fixtures under `testkit/fixtures` |
| **Conformance (universal)** | Invariants run against *any* repo | `testkit` invariant library |
| Corpus integration | Pinned real repos, rebranded to synthetic names | corpus runner (nightly + on demand) |
| Differential | New engine vs `rebrand.mjs` on Akeru → High Spire | parity harness |
| Platform | Windows/macOS/Linux, CRLF, case-insensitive FS, long paths | CI matrix |
| Performance | Budgets from [02](02-architecture.md) | benchmark suite with thresholds |
| Mutation testing | `core` and `engine` decision logic | Stryker (on schedule, not per PR) |
| Agent evaluations | See below | scripted harness |

## Universal invariants (the conformance suite)

Each invariant is a pure function `(before: Tree, after: Tree, run: RunInfo) → Result` that knows nothing about a project.

| ID | Invariant |
| --- | --- |
| I1 | **Idempotence**: planning on `after` yields an empty plan (except open review items) |
| I2 | **Round trip**: rebranding A→B then B→A restores `before`, modulo protected spans and recorded collisions |
| I3 | **Protected spans are byte-identical** (every `protect` decision, every legal/attribution span) |
| I4 | **No stray old forms**: every remaining old-brand occurrence is covered by a protect decision or open review item |
| I5 | **Word alignment**: no replacement happened mid-word |
| I6 | **Style preservation** for every rewrite |
| I7 | **Path/content consistency**: renamed files' references (per adapter knowledge) resolve; no dangling imports from renames |
| I8 | **No collisions/merges**: file count preserved except explicit renames; no overwritten targets |
| I9 | **Binary files byte-identical** (unless renamed) |
| I10 | **Encoding/EOL/BOM/mode preserved** outside edited ranges |
| I11 | **Determinism**: shuffled input order, different OS, different run → identical plan hash |
| I12 | **Undo**: apply then undo restores a byte-identical tree (including renames and modes) |
| I13 | **Plan drift refusal**: modifying a file after planning makes apply fail without writing |
| I14 | **Lockfiles untouched** (regenerate-only) |
| I15 | **Atomicity**: fault injection mid-apply leaves the tree equal to before |
| I16 | **No code execution** from the target repo during any stage (sandboxed spawn audit) |

The suite is a library plus `rebadge evaluate`, so it runs on fixtures in CI **and** on any real project locally.

## Evaluation harness

`rebadge evaluate [--oracle]` on any repo (copy, never the live tree):

1. Runs a rebrand to a synthetic brand and back (round trip) using the repo's config (or detection).
2. Runs invariants I1-I16.
3. Optionally runs the project's **oracle** (typecheck/build/test commands from config) on the rebranded copy.
4. Writes a **scorecard** (`evaluations/<project>/<date>.json` + markdown summary).

Scorecard fields: invariants pass/fail, occurrences by surface, auto-decided %, review items (and per 1k
occurrences), leftover count, advisories by severity, wall time, peak memory, oracle result and duration, tool and
preset versions, tree hash.

Tracked over time to see whether presets/policy are improving ("review items per 1k occurrences" falling; "oracle
pass" rising) and to detect regressions.

## Corpus

`testkit/corpus/manifest.jsonc`: pinned `{ name, repo, sha, license, ecosystems, oracleCommands, notes }`. Selection
rules: permissive licence (MIT/Apache/BSD), diverse ecosystems, no secrets, size bands. Initial targets (finalised in P5):

- Akeru Bot snapshot (T3 Code family; also the parity input) and High Spire output (golden).
- T3 Code upstream snapshot (the original source of the family).
- A Next.js app, a Vite + React app, an Expo app, an Electron app, a Rust or Python CLI (to prove non-JS generality),
  plus one repo where the brand is a common English word (stress for word alignment).
- Adversarial synthetic repos: brand as substring everywhere, CRLF/BOM/UTF-16 files, case-only renames, symlink loops,
  huge minified files, colliding rename targets.

CI: PR runs fixtures + a small corpus subset; nightly runs the full corpus + oracles; results published as scorecards.

## Differential parity (one-time acceptance, then regression)

Run new engine on the pinned Akeru snapshot with config derived from `rebrand.mjs`'s rules; diff against the script's
output. **Every difference must be classified**: `improvement` (documented, e.g. fewer false positives), `config-gap`
(add to config/preset), or `bug`. Goal at G1: zero unexplained differences. The intentional-difference list is kept in
the repo as a golden file.

## Agent evaluations

Scripted scenarios (corpus repo + task prompt + only skill/MCP available). Measure: success (invariants + oracle +
correct handling of identity advisories), number of tool calls, token cost, wrong decisions vs golden, whether the
human was told about `needs-human` items. Run with a scripted baseline agent (deterministic, in CI) and real agents
(manual/scheduled, results stored).

## Test conventions

- Fixtures are built by `testkit` builders, not hand-copied directories, wherever possible (readable, parametric).
- No sleeps or polling; ports (`Clock`, `FileSystem`, `Vcs`) are faked; fault injection via the fake FS.
- Every bug gets a failing test first; regression fixtures are named after the bug ID/ADR.
- Coverage thresholds on `core` (high) and `engine`; but **invariants and mutation score** are the real quality bar.
- Tests may be slow only in `corpus` and `mutation` suites, which are separate scripts.
