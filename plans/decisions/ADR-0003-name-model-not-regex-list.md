---
title: Name model with leftmost-longest Aho-Corasick DFA matcher and possible-match discovery
status: accepted
updated: 2026-12-06
---

# ADR-0003: Name model with leftmost-longest Aho-Corasick DFA matcher, not a regex rule list

## Context
Ad-hoc rebrand scripts encode renames as an *ordered* list of regexes. Rule order carries correctness, every new
variant requires editing code, special cases accumulate, and naive tries or regex backtracking can degrade to $O(n \cdot L)$ or super-linear worst-case time. At the same time, real codebases contain mixed-case separator forms (`Acme_Cloud`, `Acme-Cloud`), ad-hoc variants (`acme__cloud`, `ACME:cloud`), and custom strings users want to add or accept interactively.

## Decision
Model the brand as a **Name** (word sequence + per-style forms + aliases + extras) with two coordinated tracks:

1. **Exact Track — Compressed-Alphabet Leftmost-Longest Aho-Corasick DFA:**
   - Derive all canonical surface forms (including `display`, `pascal`, `camel`, `kebab`, `train`, `snake`, `title-snake`, `screaming`, `screaming-kebab`, `joined-lower`, `joined-upper`, `dotted`, `title-dotted`, `path`, `title-path`, `scope`, plus `aliases`, `extras`, and user-configured `overrides`).
   - Compile them into a single **Compressed-Alphabet Leftmost-Longest Aho-Corasick DFA** backed by a `Uint8Array` ASCII equivalence-class table and a flat `Int32Array` transition table, achieving strict $O(n)$ worst-case time complexity (zero backtracking, one typed-array lookup per code unit) and lazy line/column/byteOffset tracking.
   - Accept hits only on word-aligned boundaries and substitute the target brand's form in the **same style**.
   - Users can add arbitrary custom exact matches via `overrides` in `rebadge.jsonc` (or via `rebadge override add <from> <to>`).

2. **Discovery Track — Possible Match Discovery:**
   - Perform a single-pass case-folded / separator-agnostic near-miss scan (`discoverPossibleMatches`) for non-canonical separator/casing combinations (e.g., `acme__cloud`, `ACME:cloud`, `acme_Cloud`) and unaligned substrings (e.g., `myacmecloudapp`) not already matched by the Exact Track.
   - Infer per-word casing- and separator-preserving replacement suggestions, report them in `scan`/`plan`/MCP, and allow users to review and accept them into `rebadge.jsonc` `overrides` (via `rebadge discover [--accept] [--apply]`) rather than silently mutating uncertain matches.

See [03-domain-model](../03-domain-model.md).

## Alternatives considered
- **Ordered regex list**: fragile, order-dependent, unportable across repos, and vulnerable to backtracking.
- **Prefix Trie (restarted per position)**: deterministic, but $O(n \cdot L)$ worst-case on adversarial overlapping prefixes and higher per-character `Map` overhead than a flat DFA.
- **AST-based renaming per language**: precise for identifiers but language-specific, heavy, and blind to strings, paths, docs, and manifests. Could complement adapters later.
- **Unchecked case-insensitive replace**: breaks on mixed styles, acronyms, and word boundaries; replaced by exact matching + explicit Possible Match Discovery.

## Consequences
- Order of forms stops mattering; adding a style, alias, or override is pure data.
- Guaranteed strict $O(n)$ scan time even on adversarial inputs, and directly portable to Rust (`&[u8]` + flat `Vec<u32>` DFA) in the future.
- Property-testable guarantees (word alignment, style preservation, DFA-vs-reference equivalence, idempotence, round trip).
- Non-canonical variants are surfaced safely with suggested replacements instead of being silently missed or dangerously auto-rewritten.
