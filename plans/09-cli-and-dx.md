---
title: CLI and developer experience
status: draft
updated: 2026-12-05
---

# CLI and developer experience

Back to [plan](plan.md). Goal: **clone → rebrand in seconds**, with a first run that teaches the product.

## Design principles

1. **Safe by default.** Every command that could change files shows a plan first. `apply` is the only writer.
2. **One question.** Detection fills everything it can; the user supplies the new name.
3. **Progressive disclosure.** Summary (3 numbers) → clusters → occurrences → raw diff. Never dump 10,000 lines.
4. **Every output ends with `next:`**: the exact command to run next and why.
5. **Errors are documentation.** Typed error codes with cause, fix hint, docs anchor.
6. **Fast.** Budgets in [02](02-architecture.md). Show progress only when it would exceed ~1 s.
7. **Plain and accessible.** Respects `NO_COLOR`, non-TTY, narrow terminals; no animation spam.
8. **Same engine, same facts** in CLI, JSON, MCP and library.

## Zero-config first run

```
$ npx rebadge "Akeru Bot" "High Spire"        # dry run by default
rebadge 0.1.0  ·  scanning 2,794 files … 1.3 s

  Detected    node (pnpm workspaces) · electron · expo · github-actions · docker
  Old brand   Akeru Bot  (also: akeru, AKERU_*, @akeru/*, dev.leodoes.akeru)        ← confirm with --yes or edit config
  Will rewrite  11,342 occurrences in 2,611 files · rename 17 paths
  Protected      86 spans  (LICENSE, legal/, CHANGELOG.md, upstream URLs, attribution)
  Needs you      6 clusters  → rebadge review
  Heads up       4 action advisories  → rebadge doctor

next: rebadge review        # resolve the 6 open questions
```

`rebadge init` does the same detection but writes `rebadge.config.jsonc` and explains each field. The one-liner above
is `init + plan` without writing config unless `--save`.

### Old-brand detection

Evidence ranked: `package.json#name` and scope, git remote repo name, most frequent word-aligned token across
manifests/paths, README title. Shown with confidence and counts; ambiguity (two candidates) asks one disambiguating
question. Never silently guesses.

## Commands

| Command | Purpose |
| --- | --- |
| `init` | Detect, write config, show the first plan summary |
| `scan` / `doctor` | Brand surface map, adapters, advisories (works on any repo) |
| `plan` | Build the plan; `--format diff\|json\|md`, `--check` (CI), `--out` |
| `review` | Interactive on TTY; `review list\|show <id>` otherwise |
| `decide <id>` | Record a decision (`--as protect\|rewrite --reason`) |
| `apply` | Execute a plan transactionally; `--regenerate`, `--commit`, `--allow-open` |
| `verify` | Post-conditions and optional oracle |
| `undo` | Reverse the last applied plan |
| `explain <occurrence\|cluster\|path>` | Why this decision: rules, layers, provenance |
| `sync …` | Upstream workflow ([08](08-upstream-sync.md)) |
| `evaluate` | Run the conformance suite + scorecard on this repo ([11](11-testing-and-conformance.md)) |
| `schema [name]` | Print JSON Schemas (config, plan, report, decisions) |
| `agent-docs` | Emit an AGENTS.md/SKILL snippet and MCP config for this repo ([10](10-agent-surface.md)) |
| `mcp` | Start the MCP server ([10](10-agent-surface.md)) |

Global flags: `--json`, `--cwd`, `--config`, `--quiet`, `--verbose`, `--no-color`, `--yes`.

## Exit codes (stable contract)

| Code | Meaning |
| --- | --- |
| 0 | Success / nothing to do |
| 1 | Unexpected error |
| 2 | Usage or config error |
| 3 | Review required (open clusters) |
| 4 | Verification failed |
| 5 | Plan drift (tree changed since plan) |
| 6 | Action advisories open (`doctor`/`verify --strict`) |

## Report anatomy

Header (tool, version, repo, brand mapping) · verdict (counts) · decisions by surface · review queue · advisories ·
files/renames (collapsed) · `next:`. `--format md` produces a PR-ready summary.

## Docs as part of DX

- README: 60-second quickstart with a real animated terminal capture.
- "Cookbook": rebrand a Next.js app, a Vite app, an Electron app, an Expo app, a pnpm monorepo; keeping a fork in sync.
- "Concepts" in five short pages: Name, Surface, Decision, Plan, Advisory.
- Every error code has a docs anchor. Config reference generated from the schema, so it cannot drift.

## DX acceptance tests (P8)

- A new user (human or agent) reaches an applied rebrand on a corpus repo with ≤ 3 commands and no docs lookup beyond the README.
- Median time for `init` + `plan` on the corpus: within budget.
- Usability review against a checklist (clarity of errors, recoverability, next-step quality).
