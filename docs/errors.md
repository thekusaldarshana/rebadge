# Error Codes & Exit Codes

Every operational and domain error in `rebadge` carries a stable `RebadgeErrorCode`, an actionable `remediation` message, and a `docsAnchor` pointing to a section below.

## CLI Exit Codes

| Exit Code | Constant | Meaning |
| ---: | --- | --- |
| `0` | `EXIT_CODES.SUCCESS` | Command succeeded (`--check` had no drift; `verify` passed). |
| `1` | `EXIT_CODES.UNEXPECTED_ERROR` | Unexpected internal error (`E_INTERNAL`, I/O failure). |
| `2` | `EXIT_CODES.USAGE_OR_CONFIG` | Invalid CLI usage, invalid config/schema, unsafe regex, or missing preset. |
| `3` | `EXIT_CODES.REVIEW_REQUIRED` | Open review clusters block `apply` (or `plan --check`). Resolve via `rebadge review` / `rebadge decide`. |
| `4` | `EXIT_CODES.VERIFICATION_FAILED` | `rebadge verify` found leftovers, failed idempotence, collisions, or failed adapter checks. |
| `5` | `EXIT_CODES.PLAN_DRIFT` | Working tree or inputs changed since `planHash` was computed (`E_PLAN_DRIFT`). Re-run `rebadge plan`. |
| `6` | `EXIT_CODES.ACTION_ADVISORIES` | Unacknowledged `action`-severity advisories exist (when enforced via `--strict-advisories` or `verify`). |

---

## Error Reference

### `e_invalid_name`

The `from` or `to` brand name is empty, contains no recognizable word tokens, or produces an invalid identifier.
**Remediation:** Provide a non-empty brand name (e.g. `"Acme Cloud"` → `"North Star"`).

### `e_duplicate_alias`

Two brand names or aliases normalize to the same token sequence or collide in style generation.
**Remediation:** Remove the duplicate alias from `rebadge.jsonc` or consolidate it under one `BrandSpec`.

### `e_self_overlap`

The `from` and `to` brand names overlap in a way that violates idempotence (re-running `rebadge` would match the newly rewritten output).
**Remediation:** Ensure `to` does not contain `from` (or add explicit protect/override rules to disambiguate).

### `e_unsafe_regex`

A policy rule's `textRegex` or `lineRegex` failed static ReDoS validation (nested quantifiers, backreferences `\1`–`\9`, or length > 512 chars).
**Remediation:** Rewrite the pattern as a linear-time regex or use exact `text` / `lineContains` / glob selectors instead. See [docs/security.md](security.md).

### `e_ambiguous_policy`

Two policy rules with identical specificity and conflicting actions (`rewrite` vs `protect`) matched the same occurrence.
**Remediation:** Narrow one rule's `when` selector, add `explicitPriority`, or record a cluster decision with `rebadge decide`.

### `e_config_invalid`

`rebadge.jsonc` or `.rebadge/decisions.jsonc` failed JSONC parsing or v1 JSON Schema validation.
**Remediation:** Inspect the reported `pointer` path and validate against `rebadge schema config`.

### `e_config_not_found`

No `rebadge.jsonc` was found and no inline `<Old> <New>` arguments were provided.
**Remediation:** Run `rebadge init --to "<New Brand>"` or pass inline `<Old> <New>` arguments.

### `e_preset_not_found`

A preset name referenced in `rebadge.jsonc` (`extends`) or `--preset` does not exist in the built-in catalog.
**Remediation:** Check available presets: `oss-attribution`, `node-monorepo`, `electron`, `expo`, `python`, `cargo`, `docker`, `github-actions`.

### `e_plan_not_found`

No saved plan artifact (`.rebadge/plan.json`) was found when expected.
**Remediation:** Run `rebadge plan --out .rebadge/plan.json` first.

### `e_plan_invalid`

A saved plan artifact or ledger file is malformed or fails schema validation.
**Remediation:** Regenerate the plan with `rebadge plan`.

### `e_plan_drift`

The current repository state, config, or decisions hash no longer matches the expected `planHash` (exit code 5).
**Remediation:** Re-run `rebadge plan` to inspect the updated diff and obtain the new `planHash` before running `rebadge apply`.

### `e_review_required`

One or more review clusters remain undecided when attempting `rebadge apply` (exit code 3).
**Remediation:** Run `rebadge review list`, inspect clusters with `rebadge review show <id>`, and record decisions with `rebadge decide <id> --as protect|rewrite --reason "<why>"`.

### `e_action_advisories`

Unacknowledged `action`-severity advisories are present (exit code 6).
**Remediation:** Run `rebadge doctor`, address or verify each item, and acknowledge with `rebadge doctor ack <advisoryId> --reason "<why>"`.

### `e_dirty_worktree`

A git working tree has uncommitted changes where a clean tree is required (e.g. `apply` without `--allow-dirty` or `sync`).
**Remediation:** Commit or stash local changes, or pass `--allow-dirty` if intentionally running on a dirty tree.

### `e_path_escape`

A file path, symlink target, config path, or MCP argument attempted to escape the repository root, contained `..` or NUL bytes, or used a Windows-reserved filename.
**Remediation:** Use safe repository-relative paths confined inside the workspace root. See [docs/security.md](security.md).

### `e_rename_collision`

Two or more planned file/directory renames map to the same destination path, or collide with an existing file (including case-insensitive collisions).
**Remediation:** Protect one of the colliding paths in `rebadge.jsonc` or rename it manually before re-planning.

### `e_apply_failed`

An unexpected filesystem error occurred while applying edits or renames; `rebadge` automatically attempts transactional rollback.
**Remediation:** Check filesystem permissions and disk space, inspect `git status`, or run `rebadge undo` if a ledger exists.

### `e_undo_failed`

`rebadge undo` could not reverse the last apply (missing ledger or post-apply manual edits conflict with recorded hashes).
**Remediation:** Inspect `.rebadge/ledger.json` or use `git checkout` / `git reset` to revert manually.

### `e_verify_failed`

`rebadge verify` detected leftover unreviewed brand occurrences, failed idempotence, rename collisions, or failing adapter checks (exit code 4).
**Remediation:** Inspect the verify report (`rebadge verify --json`), resolve leftovers or regenerate lockfiles (`rebadge apply --regenerate`), and re-verify.

### `e_sync_failed`

An upstream sync operation (`sync init`, `sync status`, `sync radar`, `sync run`, `sync abort`) failed due to missing git repo, invalid upstream ref, uncommitted changes, or merge conflict hotspots.
**Remediation:** Follow the returned `remediation` steps; if a sync merge is in progress, resolve conflict hotspots or run `rebadge sync abort`.

### `e_unknown_cluster`

The cluster ID passed to `rebadge review show` or `rebadge decide` does not exist in the current plan.
**Remediation:** Check the `Nearest cluster IDs` hint in the error message or run `rebadge review list`.

### `e_usage`

Invalid CLI flags, missing required arguments, or mutually exclusive options (exit code 2).
**Remediation:** Run `rebadge --help` or follow the remediation hint in the error output.

### `e_internal`

An unexpected internal invariant failure (exit code 1).
**Remediation:** Re-run with `--json` and open an issue with the minimal reproduction and error payload.
