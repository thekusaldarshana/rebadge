---
title: Phase 6, Upstream sync
status: active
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

- [ ] P6.01 Sync state model and trailers (`Rebadge-Upstream`, `Rebadge-Config`); recoverable from git history
  - depends: P5.11
  - Done when: deleting `.rebadge/sync-state.json` and running `sync status` reconstructs state from commits.

- [ ] P6.02 `sync init` / `sync status`: register upstream, baseline snapshot, divergence and config-drift reporting
  - depends: P6.01
  - Done when: works on fixtures; clear messages for missing remote, shallow clones, force-pushes.

- [ ] P6.03 Snapshot worktree creation and cleanup via the `Vcs` port; apply stored rebrand; commit with trailers
  - depends: P6.02
  - Done when: snapshot commits are reproducible (same upstream sha + config → same tree hash); worktree cleaned on success and failure.

- [ ] P6.04 Merge step: merge snapshot into the current branch with correct merge-base; `--snapshot-only`; never auto-resolve, never push
  - depends: P6.03
  - Done when: second and third syncs conflict only on deliberately edited files in the scripted repo.

- [ ] P6.05 New-identifier radar: diff clusters and surfaces between snapshots; ranked output with stable IDs and `decide` integration
  - depends: P6.03, P3.08
  - Done when: injected new domain/telemetry key/endpoint/new `~/.oldname` path are all reported; false-alarm rate measured on real history.

- [ ] P6.06 Merge assistance: conflict hotspot summary (brand-related vs real), overlap of fork-modified files with upstream changes, optional structure-aware merge driver hook
  - depends: P6.04
  - Done when: hints verified on fixtures; the driver integration is optional and documented.

- [ ] P6.07 Config-change handling: re-snapshot/rebase-baseline flow when aliases or decisions change
  - depends: P6.04
  - Done when: changing a decision then syncing yields a coherent history with an explained re-baseline commit.

- [ ] P6.08 Replay real history: T3 Code → Akeru (and Akeru → High Spire) snapshots as an acceptance test; document the multi-hop limitation and v2 idea
  - depends: P6.05, P6.06
  - Done when: replay passes; limitations recorded in 13; cookbook page written.
