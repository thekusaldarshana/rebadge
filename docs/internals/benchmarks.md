# Benchmarks

Performance budgets (from [`plans/02-architecture.md`](../../plans/02-architecture.md)):

| Workload | Budget |
| --- | --- |
| Matcher throughput on 10 MB synthetic text | < 1,500 ms |
| Plan on 3,000-file synthetic repo (~15k occurrences) | < 5,000 ms |
| Apply on 3,000-file synthetic repo | < 3,000 ms |
| Peak RSS memory | < 500 MB |

Run with `pnpm bench`. Baseline numbers are populated in Phase 1 (P1.11) and Phase 5 (P5.10).
