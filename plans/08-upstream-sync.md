---
title: Upstream sync
status: draft
updated: 2026-12-05
---

# Upstream sync

Back to [plan](plan.md). Builds on the manual workflow in `highspire/docs/high-spire/rebrand.md` and the pattern in
[Kilo Code's merge pipeline](https://deepwiki.com/Kilo-Org/kilocode/19.6-upstream-merge-process): **transform the upstream
snapshot first, merge second**, so git only sees real changes.

## The workflow, encoded

```
upstream/main (old brand) ──snapshot──► throwaway worktree ──rebadge apply──► commit "Rebrand upstream snapshot"
                                                                                    │
your main (new brand) ◄─────────────────────────── merge (merge-base = previous snapshot commit)
```

Because both sides were transformed by the same config + decisions, only your *own* changes conflict.

## Commands

| Command | Does |
| --- | --- |
| `sync init` | Register the upstream remote/ref, record it in config; create the baseline snapshot commit if missing |
| `sync status` | Upstream commits not yet merged, last snapshot, drift of decisions vs upstream |
| `sync run [--ref <rev>]` | Create worktree from upstream ref → apply stored rebrand → commit snapshot with trailers → merge into current branch (stops before merge with `--snapshot-only`) |
| `sync radar [--ref <rev>]` | **New-identifier radar** (below) without touching anything |
| `sync abort` | Remove worktree and snapshot branch |

State in `.<tool>/sync-state.json` (gitignored) plus trailers on snapshot commits
(`Rebadge-Upstream: <sha>`, `Rebadge-Config: <hash>`), so state can be rebuilt from git history.

## New-identifier radar (the part nobody else has)

Upstream changes can introduce *new external identifiers* (a new telemetry key, a new feedback endpoint, a new domain)
or *new brand-bearing surfaces*. After transforming a snapshot the engine compares it with the previous snapshot:

- new/changed clusters with `review` or `protect` outcomes involving `domain`, `url-external`, `telemetry-key`,
  `oauth-clients`, `email` surfaces;
- new files matching brand patterns;
- new occurrences in surfaces that carry advisories (e.g. a new `~/.oldname/...` path);
- decisions whose patterns no longer match (stale) or newly match unexpected places.

Output is a short, ranked list ("3 new things need a decision") with the same stable IDs and `decide` workflow. This is
what turns "re-check after each upstream sync" (a manual TODO in `rebrand.md`) into a tool feature.

## Merge assistance

- Print conflict hotspots grouped by file with a hint whether the conflict is brand-related (should be rare) or real.
- Optional integration with a structure-aware merge driver (e.g. mergiraf) for JSON/YAML/TOML/imports, behind config;
  we do not reimplement merge.
- Never auto-resolve conflicts. Never push.

## Manual-patch layer

Fork-specific changes made by hand after the rename (e.g. High Spire's privacy changes) are *not* the tool's job to
re-apply, but the tool helps keep them visible: `sync run` can list files in the merge that the fork has modified
since the last snapshot (git diff snapshot..HEAD) and flag overlap with the upstream diff, so reviewers know where
hand patches might have been disturbed.

## Edge cases

| Case | Behaviour |
| --- | --- |
| Upstream renames files that we already renamed | Snapshot is transformed independently, so renames align; if upstream *also* rebrands, radar flags brand-bearing changes |
| Config changed between syncs (new alias, new decision) | Snapshot commit records the new config hash; first run after a change shows "re-snapshot needed" and offers to rebase the baseline |
| Upstream force-pushes | Detected via merge-base; sync stops with explanation |
| Repo has submodules | Reported, not entered |
| Dirty tree | Refused (like apply), or stash with explicit flag |
| Multiple upstreams (chain: T3 Code → Akeru → High Spire) | v1 supports one upstream; chain support is a documented v2 question ([13](13-risks-and-open-questions.md)) |

## Tests

Use real history: replay the Akeru Bot → High Spire situation (two or more upstream snapshots) and a synthetic repo with
scripted upstream commits that add an external URL, rename a file, and change a protected path. Assert merges are clean
modulo intentional hand patches, and radar finds the injected identifiers. See [11](11-testing-and-conformance.md).
