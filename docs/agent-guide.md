# Rebadge Agent Guide (CLI JSON, MCP Server, CI & Skills)

`rebadge` is designed from the ground up so AI coding agents can rebrand repositories and keep forks in sync **deterministically, safely, and token-cheaply** — without ever resorting to global `sed` or blind find-and-replace.

## 1. Using `rebadge` via MCP (Recommended for Agents)

Start the stdio MCP server bound to the target repository root:

```bash
rebadge mcp --cwd /path/to/repo
```

### MCP Client Configuration Snippets

**Claude Code / Cursor / Windsurf (`mcpServers` JSON):**

```json
{
  "mcpServers": {
    "rebadge": {
      "command": "npx",
      "args": ["-y", "rebadge", "mcp", "--cwd", "."]
    }
  }
}
```

### Exposed MCP Surface

| Category | Names | Safety / Annotations |
| --- | --- | --- |
| Read-only tools | `rebadge_inspect`, `rebadge_plan`, `rebadge_diff`, `rebadge_discover`, `rebadge_review_list`, `rebadge_review_show`, `rebadge_verify`, `rebadge_handoff`, `rebadge_explain`, `rebadge_sync_status`, `rebadge_sync_radar`, `rebadge_evaluate` | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` |
| Config / decision write tools | `rebadge_decide`, `rebadge_override_add` | Writes `.rebadge/decisions.jsonc` or `rebadge.jsonc` (comment-preserving); `rebadge_decide` supports `dryRun: true` |
| Destructive tools | `rebadge_apply`, `rebadge_undo`, `rebadge_sync_run` | `destructiveHint: true`; `rebadge_apply` requires exact `planHash` |
| Resources | `rebadge://config`, `rebadge://decisions`, `rebadge://plan`, `rebadge://advisories`, `rebadge://schemas/config` | Read-only JSON/JSON Schema resources |
| Prompts | `rebrand-repo`, `semantic-finish`, `triage-review-queue`, `sync-upstream` | Pre-written safe workflows |

Every path parameter is confined strictly inside `--cwd` via `resolveWithinRoot` (`E_PATH_ESCAPE` on any escape attempt).

## 1.5 Zero-Redundancy Two-Phase Agent Harness

`rebadge` exists to **eliminate redundant AI token spend** while making rebrands safer than ad-hoc agent editing:

1. **Phase 1 — Mechanical layer (`rebadge` handles 98%+ deterministically):** canonical brand styles, identifiers, package scopes, path renames, English indefinite articles (`a` ↔ `an`), lockfile regeneration, and OSS license/attribution protection. The agent only triages open review clusters (`rebadge decide`) and never manually edits bulk occurrences.
2. **Phase 2 — Semantic handoff (`rebadge handoff --json` / `rebadge_handoff`):** emits ONE bounded JSON packet containing **only** what deterministic rewriting cannot decide:
   - `alreadyHandled.doNotRedundantlySearchFor`: canonical old-brand forms already verified clean so the agent **never wastes tokens re-grepping the repository**.
   - `brandWordFragments`: shortened single-word brand nicknames from multi-word brands (e.g., standalone `"Peak"` from `"Silver Peak"`) with exact `file:line` locations.
   - `upstreamRepoReferences`: distinct external GitHub/GitLab/Bitbucket repos remaining in scripts, CI workflows, and manifests (surfaces multi-generation grandparent forks).
   - `productCopyFiles`: top-level `README.md` / `AGENTS.md` / `CLAUDE.md` docs + inline `description`/`author`/`homepage`/`repository` metadata from manifests (so the agent doesn't open every `package.json`).
   - `untrackedAndIgnoredHits`: untracked non-ignored files and gitignored native platform manifests (`android/`, `ios/`) containing the old brand.
   - `visualBrandAssets` & `needsHumanAdvisories`: binary/SVG design assets and human-owned identity decisions.

## 2. Using `rebadge` via CLI `--json` (Contract v1)

Every CLI command supports `--json` and returns a frozen `schemaVersion: "1"` envelope:

```json
{
  "schemaVersion": "1",
  "tool": { "name": "rebadge", "version": "0.1.0" },
  "ok": true,
  "kind": "plan",
  "data": { "...": "..." },
  "next": [
    { "command": "rebadge review list", "why": "resolve 3 open review cluster(s)" }
  ],
  "warnings": [],
  "error": null
}
```

- Inspect JSON Schemas anytime via `rebadge schema config|decisions|plan|report|advisory|scorecard`.
- Generate a ready-to-paste `AGENTS.md` block for your target repo with `rebadge agent-docs`.
- Page large review queues with `--limit 20 --cursor <nextCursor>` (`truncated: true` signals more pages).

## 3. Using `rebadge` in CI

Add a non-mutating check to pull requests on rebranded forks to catch accidental brand leftovers or unreviewed external identifiers:

```bash
rebadge plan --check --json
rebadge verify --json
```

Stable exit codes:
- `0`: clean / verified
- `2`: usage, config, or plan validation error
- `3`: open review clusters remain (`E_REVIEW_REQUIRED`)
- `4`: verification failed / leftovers detected (`E_VERIFY_FAILED`)
- `5`: plan drift (`E_PLAN_DRIFT`)
- `6`: open `action`-severity advisories (`E_ACTION_ADVISORIES`)

## 4. Installing the Skill Pack

Installing `rebadge` globally automatically installs [`skills/rebadge/`](../skills/rebadge/SKILL.md) to `~/.agents/skills/rebadge` and links it into detected coding agents on your machine (Claude Code, Codex, Gemini/Antigravity, OpenCode, Cursor, Windsurf, Copilot):

```bash
npm i -g rebadge

# Inspect, reinstall, or install per-project anytime:
rebadge skills status
rebadge skills install --global     # or --project / --agent claude-code,codex
rebadge skills uninstall --global
```

Set `REBADGE_SKIP_SKILL_INSTALL=1` to skip auto-installation during `npm i -g rebadge`. Projects using `rebadge` as a dependency can also sync the bundled skill via `npx skills sync -y`.

The skill instructs agents to:
- Never use global `sed`/find-replace or hand-edit lockfiles.
- Triage every cluster with a written `--reason`.
- Surface every `needsHuman: true` identity advisory (`bundle-identity`, `url-scheme`, `update-feed-and-signing`, `oauth-clients`, `registry-name`) directly to the human before finalizing.
- Call `rebadge handoff --json` / `rebadge_handoff` after `rebadge verify` instead of redundantly grepping the repo.

## 5. Agent Troubleshooting

| Error Code | Cause | Resolution |
| --- | --- | --- |
| `E_PLAN_DRIFT` | Working tree or config changed since `planHash` was computed | Re-run `rebadge_plan` / `rebadge plan --json` and use the fresh `planHash` |
| `E_REVIEW_REQUIRED` | Open review clusters remain | Paginate `rebadge_review_list` and record reasoned decisions with `rebadge_decide` |
| `E_UNKNOWN_CLUSTER` | Cluster ID typo or stale ID | Check the `Nearest cluster IDs` hint in `error.remediation` or call `rebadge_review_list` |
| `E_DIRTY_WORKTREE` | Uncommitted git changes before `apply` or `sync run` | Commit/stash changes first or ask the human before passing `allowDirty` |
| `E_PATH_ESCAPE` | Path parameter resolved outside repo root | Pass a relative path inside the repository root |
