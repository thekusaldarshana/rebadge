---
title: Prior art and evidence
status: active
updated: 2026-12-05
---

# Prior art and evidence

Back to [plan](plan.md). Searches done 2026-12-05 by a planning agent; only search snippets and READMEs were read, not
source. Re-verify before citing publicly.

## What exists

| Thing | Covers | Why it is not enough |
| --- | --- | --- |
| [bitranox/rename_project](https://github.com/bitranox/rename_project) | One name, 5 casings, dry-run, across a Python template | No file moves for non-Python, no protect/review, no binaries, no sync |
| [change_project_name](https://pub.dev/packages/change_project_name) | `rename.json` rules, backups, dry-run | Flutter-specific |
| [@enhancers/react-native-whitelabel](https://www.pkgstats.com/pkg:@enhancers/react-native-whitelabel), [MajoraJS](https://www.npmjs.com/package/majorajs) | Per-brand name/bundle ID/icons for RN | Design-time white-labelling of one app; mobile only |
| [@luxfi/brand](https://cdn.jsdelivr.net/npm/@luxfi/brand@1.1.2/README.md), [@forgespace/branding-mcp](https://socket.dev/npm/package/@forgespace/branding-mcp) | Brand JSON, tokens, icon generation | Greenfield apps built for theming |
| [Kilo Code upstream merge](https://deepwiki.com/Kilo-Org/kilocode/19.6-upstream-merge-process) | Codemods applied to the upstream branch *before* merging; structure-aware conflict resolution (mergiraf) | Bespoke to one repo. **Validates our sync design** ([08](08-upstream-sync.md)) |
| [UmlautAdaptarrEX forking.md](https://raw.githubusercontent.com/xpsony/UmlautAdaptarrEX/main/docs/forking.md) | One-off `rebrand.sh`; admits it skips directories | Bespoke |
| Google's suggested stack: `brand.config.ts`, CSS vars, Tailwind, Style Dictionary, next-themes, Plop | Theming/white-label for apps designed for it | Wrong problem: see [00](00-vision-and-scope.md) |

**Conclusion.** No generic tool for "rebrand a cloned repo and keep it in sync". Several teams hand-roll it. The gap is
real; the size of the market is unknown.

## Ideas worth stealing

- Kilo: transform upstream *first*, merge second, so the merge sees only real changes. Structure-aware merge for JSON/YAML/TOML.
- `rename_project`: derive all casings from one name; dry-run first.
- casm PR (NNCM → CASM): migrate legacy config automatically when renaming. Informs advisories for runtime state.
- Expo white-label write-ups: one `app.config` file selects identity (name, bundle ID, icons). Informs the Expo adapter.

## The two hand-written rebrands (our primary evidence)

Source: `~/lionsland/highspire/docs/high-spire/rebrand.md` and `~/lionsland/highspire/scripts/rebrand.mjs`.

What `rebrand.mjs` got right (we must keep):

- Longest-first replacement so `akeru-bot`, `@akeru/`, `AKERU_HOME` are never partially rewritten.
- **Masks** for external identifiers, restored after rewriting. Reported as a "kept" summary.
- Allowlist of untouched paths: `LICENSE`, `THIRD_PARTY_NOTICES*`, `legal/`, changelogs, changeset history.
- Rename files and directories with `git mv`.
- Idempotent. Dry-run with per-category counts. Lists binaries renamed by name whose pixels still show the old wordmark.
- Operates only on tracked files.

What it does by hand or hardcodes (we must fix):

| Weakness in `rebrand.mjs` | Our answer |
| --- | --- |
| Rules are an ordered regex list in code; adding a form means editing code and re-checking order | [Name model](03-domain-model.md) + leftmost-longest matcher; order stops mattering |
| Masks, allowlists, line masks keyed by filename are constants in the script | [Policy as data](04-config-and-presets.md) |
| Special cases (`akeruFeedbackUi` dataset pair, `akeru.service` guard, `\nAkeru` escapes) | Boundary-aware matching and explicit overrides in config |
| Not tested; verified by running typecheck on a 2,800-file tree | [Conformance suite](11-testing-and-conformance.md) |
| Privacy changes layered on after the rename, by hand ("re-check after each upstream sync") | Out of scope as codemod, but captured as [advisories](07-advisories.md) and sync radar |
| External identifiers surfaced only in a "kept" summary | Review queue + persistent decisions + [radar](08-upstream-sync.md) |
| `T3CODE_*`, `~/.t3` deliberately left alone, partial rebrand with no model for it | Multi-brand policy: the rebrand targets *one* old brand; other brands are protected by rule |
| No undo | [Ledger and undo](05-engine-pipeline.md#apply-transactional) |
| Runtime state, bundle IDs, signing keys discovered by pain | [Advisories](07-advisories.md) |

## Reference inputs to preserve (task P0.10)

- Upstream snapshot: Akeru Bot at `~/general/highspire/extra/repos/akeru-bot` (verify path; may be a symlink target).
- Output: `~/lionsland/highspire` (already rebranded, plus hand-applied privacy changes).
- Both are inputs to the parity test in [P5](phases/phase-5-conformance-evaluation.md). Capture pinned copies before
  anyone edits them; `lionsland/` is **not** a git repo.
