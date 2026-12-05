# Benchmarks

Performance budgets (from [`plans/02-architecture.md`](../../plans/02-architecture.md)):

| Workload | Budget | Latest Baseline (2026-12-05) |
| --- | --- | --- |
| Matcher throughput on 10 MB synthetic text (365k matches, 3 aliases + extras + override) | < 1,500 ms | **234.8 ms** (42.6 MB/s) |
| Plan on 3,000-file synthetic repo (600 changed, 1,800 occurrences) | < 2,000 ms | **540.1 ms** |
| Apply on 3,000-file synthetic repo | < 3,000 ms | **32.8 ms** |
| Undo on 3,000-file synthetic repo | — | **2.7 ms** |
| Peak RSS memory (3,000-file repo) | < 250 MB | **216.1 MB** |

## Matcher implementation decision (P1.11)

A zero-dependency first-code-unit-indexed Trie (`packages/core/src/matcher.ts`) delivers > 40 MB/s single-threaded throughput on 10 MB synthetic text with exact leftmost-longest and word-aligned semantics, beating the 1,500 ms budget by > 6×. No third-party Aho-Corasick dependency is needed.

## Worker pool decision (P2.04)

Single-threaded scanning and planning on a 3,000-file synthetic repo completes in **540.1 ms** (3.7× faster than the 2,000 ms budget), with apply in **32.8 ms** and RSS at **216.1 MB**. Adding a Node worker-thread pool would add serialization overhead and nondeterminism risk without needing the extra throughput at this scale; we keep single-threaded deterministic execution and revisit only if 30k-file benchmarks breach budget.

Run with `pnpm bench`.
