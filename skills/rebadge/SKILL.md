---
name: rebadge
description: Rebrand a cloned third-party codebase safely and deterministically using rebadge (CLI or MCP), review uncertain external references, surface human-only identity advisories, and keep rebranded forks in sync with upstream.
---

# Rebadge Agent Skill

Use `rebadge` whenever a user asks to rebrand, rename, white-label, or fork-and-rename an existing codebase, or to sync a rebranded fork with upstream.

## Hard Rules (Non-Negotiable)

1. **Never use global `sed`, `perl`, `rg --replace`, or blind find-and-replace.** Always use `rebadge` CLI (`--json`) or MCP (`rebadge_*` tools).
2. **Never text-edit lockfiles** (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`). Let the package manager regenerate them via `rebadge apply --regenerate` or an explicit install step.
3. **Never rewrite protected licenses or upstream copyright/attribution notices.**
4. **Never apply with open review clusters** (`--allow-open` is emergency-only). Inspect every cluster and record a reasoned decision (`protect` or `rewrite`) with `rebadge decide` / `rebadge_decide`.
5. **Never decide `needsHuman: true` identity advisories alone.** Always present `bundle-identity`, `url-scheme`, `update-feed-and-signing`, `oauth-clients`, and `registry-name` advisories explicitly to the human and ask for confirmation.
6. **Always pass `--plan-hash` / `planHash` to apply**, and always run `rebadge verify` / `rebadge_verify` afterwards.
7. **Zero redundant scanning:** After `rebadge verify` passes, **never** grep the repository for canonical old-brand forms listed in `alreadyHandled.doNotRedundantlySearchFor`. Call `rebadge handoff --json` / `rebadge_handoff` ONCE and touch only the targeted semantic files it surfaces.

## Standard Rebrand Workflow

### 1. Inspect (Read-Only)
- CLI: `rebadge doctor --json` and `rebadge discover --json`
- MCP: `rebadge_inspect` and `rebadge_discover`
- Note detected adapters, brand surfaces, near-miss variants (persist wanted ones with `rebadge override add` / `rebadge_override_add`), and every advisory where `needsHuman === true`.

### 2. Initialize & Plan (Read-Only)
- CLI: `rebadge init --from "<Old Brand>" --to "<New Brand>" --json` then `rebadge plan --json` (pass `--include-untracked` if warnings report untracked source files)
- MCP: `rebadge_plan` (with `savePlan: true` or `includeUntracked: true` if needed)
- Record `planHash` and check `openReviewClusterCount`.

### 3. Triage the Review Queue
- CLI: `rebadge review list --limit 20 --json` -> `rebadge review show <id> --json` -> `rebadge decide <id> --as protect|rewrite --reason "<why>" --by "agent:<model>" --json`
- MCP: `rebadge_review_list` -> `rebadge_review_show` -> `rebadge_decide`
- Read [references/judging-clusters.md](references/judging-clusters.md) for "ours vs theirs" heuristics.
- Never blindly protect every cluster just to silence the queue (verify catches leftovers and over-protect metrics).

### 4. Apply Transactionally
- CLI: `rebadge apply --plan-hash <planHash> --json`
- MCP: `rebadge_apply({ planHash })`
- If anything goes wrong, `rebadge undo` / `rebadge_undo` restores the pre-apply tree from `.rebadge/ledger/`.

### 5. Verify Mechanical Cleanliness
- CLI: `rebadge verify --json` (and `--oracle` if configured)
- MCP: `rebadge_verify`

### 6. Semantic Handoff (Zero-Redundancy Finish)
- CLI: `rebadge handoff --json`
- MCP: `rebadge_handoff`
- Act **only** on the bounded semantic items returned in the handoff packet:
  - `brandWordFragments`: shortened single-word brand nicknames at exact `file:line`
  - `upstreamRepoReferences`: grandparent/external repository URLs in scripts, CI, and manifests
  - `productCopyFiles`: top-level README/AGENTS docs + inline manifest metadata (`description`, `author`, `homepage`)
  - `untrackedAndIgnoredHits`: untracked files (fix via `--include-untracked`) or gitignored native manifests (`android/`, `ios/`)
- Present all `needsHumanAdvisories` and `visualBrandAssets` explicitly to the human (see [references/advisory-playbooks.md](references/advisory-playbooks.md)).

## Upstream Sync Workflow

When pulling upstream updates into a rebranded fork:
1. Check divergence & config drift: `rebadge sync status --json` / `rebadge_sync_status`
2. Inspect new upstream identifiers before merging: `rebadge sync radar --json` / `rebadge_sync_radar`
3. Decide any newly surfaced external domains, telemetry keys, or state paths via `rebadge decide`.
4. Run snapshot + merge: `rebadge sync run --json` / `rebadge_sync_run` (rebadge never auto-resolves merge conflicts and never pushes).
5. If conflicts occur, report `conflictHotspots` (`fork-overlap` vs `real-conflict`) to the human; after manual resolution, run `rebadge verify`.

## Reference Guides

- [Judging review clusters (ours vs theirs)](references/judging-clusters.md)
- [Advisory playbooks & human handoff](references/advisory-playbooks.md)
- [Ecosystem adapter notes](references/ecosystems.md)
