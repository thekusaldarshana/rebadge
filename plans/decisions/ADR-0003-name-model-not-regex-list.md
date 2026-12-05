---
title: Name model with leftmost-longest matcher, not a regex rule list
status: proposed
updated: 2026-12-05
---

# ADR-0003: Name model with leftmost-longest matcher, not a regex rule list

## Context
`rebrand.mjs` encodes the rebrand as an *ordered* list of regexes (`akeru-bot` before `akeru`, `AKERU` before
`AkeruX`, special cases for `akeruFeedbackUi`, `"akeru.service"`, `\nAkeru`). Order carries correctness, every new
form edits code, and special cases accumulate. A one-big-regex or naive multi-replace approach has the same issues.

## Decision
Model the brand as a **Name** (word sequence + per-style forms + aliases). Derive all surface forms, compile them into
one leftmost-longest matcher, accept hits only on word-aligned boundaries, and substitute the new brand's form in the
**same style**. Irregular exceptions are explicit overrides in config keyed by exact old form. See
[03-domain-model](../03-domain-model.md).

## Alternatives considered
- **Ordered regex list (status quo)**: simple, but fragile and unportable across repos.
- **AST-based renaming per language**: precise for identifiers but language-specific, heavy, and blind to strings,
  paths, docs, manifests (most of what a rebrand touches). Could complement adapters later.
- **Case-insensitive replace + case-preservation heuristics**: breaks on mixed styles and word boundaries.

## Consequences
- Order of forms stops mattering; adding a style or alias is data.
- Property-testable guarantees (alignment, style preservation, idempotence, round trip).
- Requires a careful tokenizer and boundary rules (risk tracked in [13](../13-risks-and-open-questions.md)).
- Parity with `rebrand.mjs` is an acceptance test, which will expose any rule the model cannot express (then: override
  or model extension, not a code special case).
