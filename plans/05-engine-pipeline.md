---
title: Engine pipeline
status: draft
updated: 2026-12-05
---

# Engine pipeline

Back to [plan](plan.md). Lives in `packages/engine` over `packages/core`. Decision:
[ADR-0004](decisions/ADR-0004-plan-artifact.md).

```
inventory → scan → classify → decide → plan → review → apply → verify → report
```

Each stage is a pure-ish function over typed inputs, replayable from artifacts, and emits structured `Reporter` events.

## 1. Inventory

- Source of files: `git ls-files -z` (tracked only, same safety property as `rebrand.mjs`) when in a git repo, else a
  filesystem walk honouring `.gitignore`-style ignores from config. Submodules reported, not entered by default.
- Per file: size, type (`text` | `binary` | `symlink` | `lockfile` | `generated`), encoding (UTF-8, UTF-8-BOM, UTF-16 LE/BE,
  or `unknown` → skipped with a note), EOL style (LF/CRLF/mixed), exec bit, case-sensitivity of the volume.
- Binary detection by **content sniffing** (NUL bytes / invalid UTF-8 ratio) + `.gitattributes` (`binary`, `-diff`)
  + preset fallback list. Never extension-only.
- Generated/minified detection (long lines, `sourceMappingURL`, `@generated`, path hints from presets) → `generated`.
- Adapters contribute **file roles** (`manifest`, `lockfile`, `bundle-config`, `native-project`...) as data.
- Safety: all paths resolved against the root; symlinks are never followed outside the root; `..` and absolute targets
  rejected.

## 2. Scan

- Per file (content and path): run the compiled matcher from `core`; produce `Occurrence[]` with byte offsets.
- Parallel across files (worker pool decision in P2); bounded memory; large files streamed or skipped by `limits`.
- Path scan covers every segment, so directory renames are planned from the same machinery.

## 3. Classify

Fill `context.role` and `surface` per occurrence using the pure classifiers in `core`, with adapter help for structured
files (e.g. JSON path `package.json#/name` → `manifest-field`). Unknowns stay `unknown`.

## 4. Decide

`policy(occurrence) → Decision` with trace. Cluster occurrences. Apply decisions file entries. Anything still `review`
goes to the queue. **Default stance:** identifiers/prose/filenames rewrite; reference-like contexts (URLs, domains,
emails, external package specs) never rewrite without a rule or decision.

## 5. Plan (the artifact)

`plan` writes `.<tool>/plan.json` (and optionally `--out`): a deterministic, canonical-JSON document.

```
Plan = {
  schemaVersion, toolVersion,
  inputs:  { configHash, decisionsHash, presetHashes, treeHash, vcs: { head, dirty } },
  files:   [ { path, contentHash, edits: [ { start, end, replacement, occurrenceId } ] } ],
  renames: [ { from, to, kind: "file" | "dir", occurrenceIds } ],
  regenerate: [ { path, command, reason } ],            // lockfiles etc., never text-edited
  review:  [ clusterId... ],                            // open questions (blocks apply unless --allow-open)
  advisories: [ ... ],                                   // see 07
  summary: { counts per surface/decision, files, bytes },
  planHash
}
```

- **Hash-anchored:** each file edit records the content hash it was computed against. `apply` refuses on drift.
- Deterministic: sorted by (path, start); no wall-clock inside hashed content.
- A plan is reviewable (`plan --format=diff` renders a unified diff), shareable and CI-checkable
  (`plan --check` exits non-zero if the tree has rebrandable leftovers).

## 6. Review

- Queue = clusters with `review` outcome, ranked by occurrence count and risk surface.
- Each item has: stable ID, representative snippets (with context windows), suggested action + confidence + why,
  affected files, "what happens if wrong".
- Resolution writes to the decisions file; re-`plan` shrinks the queue. TTY: interactive; non-TTY/agents: `review list`,
  `review show <id>`, `decide <id> --as protect|rewrite --reason ...`. See [09](09-cli-and-dx.md), [10](10-agent-surface.md).

## 7. Apply (transactional)

1. Preconditions: plan hash matches current inputs; working tree clean (or `--allow-dirty` with a recorded stash);
   no open review items (or `--allow-open`, which leaves those occurrences untouched).
2. Compute all new file contents in memory → write to temp files in the same directory (preserving mode, encoding,
   BOM, EOL).
3. Verify every source hash again; abort cleanly on drift.
4. Commit step: atomic renames of temp files over originals; then path renames via `git mv` (or `fs.rename`), ordered
   deepest-first; **case-only renames** on case-insensitive volumes go through a temp name.
5. On any failure: roll back from the in-memory/ledger inverse; leave the tree exactly as found.
6. Write ledger entry `.<tool>/ledger/<planHash>.json` (inverse patches or reliance on git) and optionally create a
   single commit with a structured trailer (`Rebadge-Plan: <hash>`).
7. Run `regenerate` steps only when asked (`--regenerate`); otherwise print the exact commands.

`undo` reverses the last applied plan using the ledger (or `git revert` of the tagged commit when it exists).

## 8. Verify

Post-conditions, independent of how apply worked (reused by the [conformance suite](11-testing-and-conformance.md)):

- No old-brand forms remain **except** protected spans and recorded decisions (leftover scan).
- Protected spans byte-identical to before.
- No rename target collisions; no two files merged by a rename.
- Path ↔ content consistency (imports/requires of renamed files resolve for adapters that know how, e.g. node).
- Adapter checks (e.g. `package.json` valid, workspace scope consistent).
- Optional **oracle**: run configured commands (typecheck/test); report pass/fail with output.
- Idempotence probe: a fresh `plan` is empty (or equals the open-review set).

## 9. Report

One structured `Report` object rendered three ways: human (TTY), `--json` (contract), `--format=md` (PR description).
Always ends with `next:` actions. See [09](09-cli-and-dx.md).

## Failure and edge handling (explicit design decisions)

| Case | Behaviour |
| --- | --- |
| Unknown/UTF-16/Latin-1 file | UTF-16 handled via BOM; undecodable files skipped and listed; never corrupted |
| CRLF, BOM, trailing newline | preserved byte-for-byte outside edited ranges |
| Executable bit, symlinks | preserved; symlink targets inside root are rewritten only if the *link name* matches |
| Brand inside binary | not edited; listed in advisories (`binary-name`, `binary-content` best effort via strings for SVG/text-in-binary: out of scope v1) |
| SVG with wordmark text | treated as text, rewritten, plus advisory "visual identity needs review" |
| Rename collides with existing file | plan error with both paths; never overwrite |
| New brand already present in tree | collision warning with counts (ambiguity hazard) |
| Very large file / minified | skipped by limits; advisory |
| Monorepo nested git repos / submodules | not entered; reported |
| Windows paths, long paths | VFS normalises; tested in CI matrix |
