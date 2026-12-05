---
title: Domain model
status: draft
updated: 2026-12-05
---

# Domain model

Back to [plan](plan.md). Lives in `packages/core`. Decision: [ADR-0003](decisions/ADR-0003-name-model-not-regex-list.md).

The central idea: **a brand is a Name, not a string.** Instead of an ordered list of regexes where order encodes
correctness (`rebrand.mjs`), we model names as word sequences, generate every surface form, match them with one
leftmost-longest automaton, and substitute while preserving the style of the match.

## Name

```
Name = {
  words:   ["high", "spire"]              // ordered, lowercase, no separators
  display: "High Spire"                   // prose form (derivable, overridable)
  joined:  "highspire"                    // how it is written with no separators (derivable, overridable)
  extras:  { reverseDns: "dev.kusaldarshana.highspire", scope: "@highspire", ... }  // named non-derivable forms
}
```

- Defaults are derived from `words` (`display` = Title Case words, `joined` = concatenation). Anything irregular is an
  explicit override in config ([04](04-config-and-presets.md)).
- Brands that are one word (`akeru`) and brands written as two words but identifier-joined (`highspire`) both work:
  the model distinguishes `display` from `joined`.
- **Old brand** may declare several `aliases` that map to the new brand (many-to-one): `Akeru Bot` and bare `Akeru` both
  become `High Spire`. Aliases are sequences of words, so `AkeruBot`, `akeru-bot`, `AKERU_BOT` all match without
  hand-written rules.

## Styles and forms

A **style** is a writing convention. Core supports: `display` (words with spaces), `pascal`, `camel`, `kebab`, `snake`,
`screaming` (UPPER_SNAKE), `screaming-kebab`, `joined-lower`, `joined-upper`, `dotted`, `path` (slash-separated).
Mixed identifiers (`akeruFeedbackUi`, `AKERU_HOME`, `@akeru/pkg`) are handled by treating the brand as a *prefix, infix
or suffix word-run inside a larger identifier*. See Tokenizer and Matching.

`forms(name)` returns the finite set of surface strings per style. The new brand's forms are the substitution targets;
the old brand's forms (plus aliases) are the search patterns.

## Tokenizer

`splitIdentifier(s) → Word[]` splits on case boundaries (`aB`, `ABc`), digits, and separators `_ - . / @ : space`, and
records the *style signature* (which separators, which case pattern) so the original can be reconstructed. It is
Unicode-aware (NFC-normalised comparison, no ASCII-only assumptions) and has no locale dependency.

## Matching

1. Compile all old-brand surface forms (every style × alias) into one automaton (Aho-Corasick or a trie with
   leftmost-longest semantics). No ordered rule list; order cannot matter.
2. Candidate hits are accepted only if **word-aligned** for the style that matched:
   - left boundary = start of text, a non-alphanumeric char, or a lower→Upper / letter→digit case boundary;
   - right boundary likewise.
   So `akeru` matches in `akeru-bot` and `AkeruMemoryRevision` but not inside an unrelated word (`makeruns`).
   Brands that are common English words (`mask`, `relay`) therefore do not corrupt `masked` / `relayed`.
3. Joined forms (`akeru`, `highspire`) are inherently ambiguous with longer words; they match only on word-aligned
   boundaries *and* are subject to policy (see Contexts), with a config switch to require explicit boundaries.

## Substitution

`rewrite(match) → string` picks the new brand's form **in the same style** as the matched form, so
`AKERU_HOME → HIGHSPIRE_HOME`, `akeruFeedbackUi → highSpireFeedbackUi`, `Akeru Bot → High Spire`.
Style conflicts that need human intent (the `dataset`/`data-*` attribute pair that `rebrand.mjs` special-cases) are
expressed as **overrides keyed by exact old form** in config, not code.

Idempotence follows: after rewriting, old forms no longer match, so a second plan is empty. If the new brand contains
the old brand (rebrand `Akeru → AkeruPro`), the matcher detects *self-overlap* and the planner enforces single-pass
semantics plus a collision warning.

## Occurrence

```
Occurrence = {
  id:       stable hash(path, offset, matchedText)
  where:    { kind: "content" | "path", file, byteStart, byteEnd, line, column }
  matched:  { text, style, nameRef: old-alias-id }
  context:  { fileKind, role, snippet }       // role: see Contexts
  surface:  SurfaceId
  decision: Decision | undefined
}
```

## Contexts (syntactic role)

Pure, heuristic classification of *what the match is part of*, derived from text + file kind, without executing
anything. Roles: `identifier`, `string-literal`, `comment`, `prose`, `url-host`, `url-path`, `email`, `package-spec`,
`path-segment`, `key`, `value`, `import-specifier`. Each role has a cheap classifier. Unknown → `unknown` (never guessed).

URLs, emails, `owner/repo` slugs and external package specs are **reference-like**; the default policy never rewrites
them without a decision (they usually point at someone else's property).

## Surfaces

The *semantic* kind of thing an occurrence belongs to. Surfaces drive default policy, reporting and advisories.

| Surface | Examples | Default |
| --- | --- | --- |
| `identifier` | class/function/variable names | rewrite |
| `package-scope` | `@akeru/shared` (workspace-local) | rewrite |
| `env-var` | `AKERU_HOME` | rewrite + advisory |
| `manifest-field` | `package.json#name`, `bin` | rewrite (adapter) |
| `filename` | `akeru-entrypoint.sh` | rewrite |
| `bundle-id` | `dev.leodoes.akeru` | rewrite + advisory |
| `url-scheme` | `akeru://` | rewrite + advisory |
| `runtime-state-path` | `~/.akeru`, `app.getPath("userData")/akeru` | rewrite + advisory (migration) |
| `storage-key` | localStorage/IndexedDB/DB names | rewrite + advisory |
| `url-external` | `github.com/opencoredev/akeru-bot` | **protect/review** |
| `domain` | `akeru.bot` | **review** |
| `email` | `hi@akeru.bot` | **review** |
| `telemetry-key` | analytics project keys | review + advisory |
| `legal` | `LICENSE`, `MIT-Akeru.txt`, `THIRD_PARTY_NOTICES` | **protect** |
| `attribution` | "Akeru Bot by Leo" lines in README | **protect** |
| `changelog` | `CHANGELOG.md`, `.changeset/*.md` | **protect** |
| `prose` | docs, README body | rewrite |
| `comment` | code comments | rewrite |
| `ci-config` | workflow names, job ids | rewrite; secrets names review |
| `lockfile` | `pnpm-lock.yaml` | **regenerate**, never text-edit |
| `binary-name` | `akeru-icon.png` | rename; advisory (pixels) |
| `generated` | minified bundles, source maps | skip + advisory |

Surfaces and their defaults are **data** in presets, not a switch statement in code.

## Decision

```
Decision = { action: "rewrite" | "protect" | "review", source: Provenance, reason?: string }
Provenance = { kind: "policy-rule" | "preset" | "user-decision" | "agent-decision" | "default", ref: string }
```

`review` is a first-class outcome: the tool *asks* instead of guessing. Resolved reviews become `user-decision` /
`agent-decision` entries in the decisions file ([04](04-config-and-presets.md)) so the next run (or next fork) asks less.

## Policy

Ordered, declarative rules with an explicit **specificity** score; the most specific match wins, ties break by order
and a lint warns about ambiguous overlaps.

```
rule = {
  id, description,
  when: { paths?: glob[], fileKinds?: [], surfaces?: [], roles?: [], text?: regex|literal, nameRef?: [] },
  then: { action, reason? }
}
```

Evaluation returns the decision **and a trace** (`rules consulted, winner, why`) for `explain`. The policy engine is a
pure function `(occurrence, policy) → Decision`.

## Cluster

Occurrences are grouped by `(surface, matched form, normalised context pattern)` into clusters with a stable ID (hash).
Reviewing happens per cluster ("14 occurrences of `https://github.com/opencoredev/akeru-bot/...` in 9 files"), which is
what makes the queue short and agent-friendly. A decision can target a cluster or a narrower rule.

## Invariants the model guarantees (tested as properties in P1)

- Word-aligned matching: no match starts or ends mid-word.
- Style preservation: `style(rewrite(m)) = style(m)`.
- Idempotence: `plan(apply(plan(x))) = ∅`.
- Round trip: `apply(B→A) ∘ apply(A→B) = id` on text with no protected spans or collisions.
- Protected spans are byte-identical after apply.
- Determinism: permuting input order does not change the plan.
