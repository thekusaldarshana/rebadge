---
title: Phase 6, Upstream sync
status: done
updated: 2026-12-05
---

# Phase 6: Upstream sync

Back to [plan](../plan.md). Design: [08-upstream-sync](../08-upstream-sync.md).

**Goal:** keep a rebranded fork current with upstream, with the rebrand re-applied deterministically and new external
identifiers surfaced automatically.

**Exit criteria:** on a scripted multi-snapshot repo and on the real Akeru → High Spire situation, `sync run` produces
clean snapshot commits and merges that conflict only on intentional fork changes; radar finds every injected identifier;
state is recoverable from git history alone.

## Tasks

- [x] P6.01 Sync state model and trailers (`Rebadge-Upstream`, `Rebadge-Config`); recoverable from git history (2026-12-05)
  - depends: P5.11
  - Done when: deleting `.rebadge/sync-state.json` and running `sync status` reconstructs state from commits.

- [x] P6.02 `sync init` / `sync status`: register upstream, baseline snapshot, divergence and config-drift reporting (2026-12-05)
  - depends: P6.01
  - Done when: works on fixtures; clear messages for missing remote, shallow clones, force-pushes.

- [x] P6.03 Snapshot worktree creation and cleanup via the `Vcs` port; apply stored rebrand; commit with trailers (2026-12-05)
  - depends: P6.02
  - Done when: snapshot commits are reproducible (same upstream sha + config → same tree hash); worktree cleaned on success and failure.

- [x] P6.04 Merge step: merge snapshot into the current branch with correct merge-base; `--snapshot-only`; never auto-resolve, never push (2026-12-05)
  - depends: P6.03
  - Done when: second and third syncs conflict only on deliberately edited files in the scripted repo.

- [x] P6.05 New-identifier radar: diff clusters and surfaces between snapshots; ranked output with stable IDs and `decide` integration (2026-12-05)
  - depends: P6.03, P3.08
  - Done when: injected new domain/telemetry key/endpoint/new `~/.oldname` path are all reported; false-alarm rate measured on real history.

- [x] P6.06 Merge assistance: conflict hotspot summary (brand-related vs real), overlap of fork-modified files with upstream changes, optional structure-aware merge driver hook (2026-12-05)
  - depends: P6.04
  - Done when: hints verified on fixtures; the driver integration is optional and documented.

- [x] P6.07 Config-change handling: re-snapshot/rebase-baseline flow when aliases or decisions change (2026-12-05)
  - depends: P6.04
  - Done when: changing a decision then syncing yields a coherent history with an explained re-baseline commit.

- [x] P6.08 Replay multi-snapshot history acceptance test; document the multi-hop limitation and v2 idea (2026-12-05)
  - depends: P6.05, P6.06
  - Done when: replay passes; limitations recorded in 13; cookbook page written.
