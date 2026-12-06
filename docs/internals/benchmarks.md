# Benchmarks

Performance budgets (from [`plans/02-architecture.md`](../../plans/02-architecture.md)):

| Workload | Budget | Before (Prefix Trie) | After (Aho-Corasick DFA, 2026-12-06) |
| --- | --- | --- | --- |
| Matcher dense 10 MB synthetic text (365k matches, 3 aliases + extras + override) | < 1,500 ms | 301.5 ms (33.2 MB/s) | **178.7 ms (56.0 MB/s)** |
| Matcher sparse 10 MB realistic codebase text (12,971 matches) | — | — | **72.0 ms (139.0 MB/s)** |
| Matcher adversarial $O(n)$ 200k repeated prefix (`"a".repeat(200_000)` + 500-char pattern) | < 100 ms | $O(n \cdot L)$ worst-case | **1.87 ms** (strict $O(n)$) |
| Plan on 3,000-file synthetic repo (600 changed, 1,800 occurrences, incl. possible-match discovery) | < 2,000 ms | 606.0 ms | **509.1 ms** |
| Apply on 3,000-file synthetic repo | < 3,000 ms | 33.4 ms | **28.3 ms** |
| Undo on 3,000-file synthetic repo | — | 3.1 ms | **2.1 ms** |
| Peak RSS memory (3,000-file repo) | < 500 MB | 279.6 MB | **217.7 MB** |

## Matcher implementation decision (ADR-0003)

`packages/core/src/matcher.ts` implements a zero-dependency **Compressed-Alphabet Leftmost-Longest Aho-Corasick DFA**:
- Compresses all distinct pattern code units into dense equivalence classes (`Uint8Array` ASCII table + `Map` for non-ASCII).
- Encodes the full flat `Int32Array` transition table as signed row offsets (`nextState * numClasses`, negated when output-bearing) plus a single-lookup `rootAsciiTrans[0..127]` dispatch table for root fast-skipping.
- Guarantees strict $O(n)$ worst-case time complexity (zero backtracking) with lazy line/column/UTF-8 byte-offset tracking, delivering **139 MB/s** on sparse codebases, **56 MB/s** on extreme-density text, and **< 2 ms** on 200k adversarial overlapping prefixes.

## Worker pool decision (P2.04)

Single-threaded scanning, possible-match discovery, and planning on a 3,000-file synthetic repo completes in **509.1 ms** (3.9× faster than the 2,000 ms budget), with apply in **28.3 ms** and RSS at **217.7 MB**. We keep single-threaded deterministic execution and revisit only if 30k-file benchmarks breach budget.

Run with `pnpm bench`.
