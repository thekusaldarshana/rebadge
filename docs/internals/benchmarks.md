# Benchmarks

Performance budgets (from [`plans/02-architecture.md`](../../plans/02-architecture.md)):

| Workload | Budget | Latest Baseline (2026-12-05) |
| --- | --- | --- |
| Matcher throughput on 10 MB synthetic text (365k matches, 3 aliases + extras + override) | < 1,500 ms | **235.7 ms** (42.4 MB/s) |
| Plan on 3,000-file synthetic repo (~15k occurrences) | < 5,000 ms | Pending P2/P5 |
| Apply on 3,000-file synthetic repo | < 3,000 ms | Pending P2/P5 |
| Peak RSS memory | < 500 MB | Pending P5 |

## Matcher implementation decision (P1.11)

A zero-dependency first-code-unit-indexed Trie (`packages/core/src/matcher.ts`) delivers > 40 MB/s single-threaded throughput on 10 MB synthetic text with exact leftmost-longest and word-aligned semantics, beating the 1,500 ms budget by > 6×. No third-party Aho-Corasick dependency is needed.

Run with `pnpm bench`.
