# rebadge

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node >= 22](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](package.json)
[![Zero Telemetry](https://img.shields.io/badge/telemetry-none-lightgrey.svg)](docs/security.md)

**Rebrand cloned third-party codebases safely, deterministically, and keep forks in sync with upstream.**

`rebadge` is a universal CLI, TypeScript library, and MCP server that renames a product across identifiers, file paths, manifests, configs, and docs in seconds — while keeping licenses, attribution, lockfiles, and external third-party references intact, surfacing honest advisories for things no codemod can fix, and replaying your rebrand cleanly onto future upstream commits.

> `rebadge` is **not** a runtime theming or design-token library. It transforms forked source repositories at rest.

---

## Why `rebadge`?

- **Name model, not fragile regex lists:** Declare `"Acme Cloud"` → `"North Star"` once; `rebadge` compiles all 11 casing variants (`AcmeCloud`, `acmeCloud`, `acme-cloud`, `acme_cloud`, `ACME_CLOUD`, `acme.cloud`, …) into a single leftmost-longest, word-aligned Trie matcher (`> 25 MB/s`, zero ReDoS, never corrupts `radiobeacon` when renaming `Beacon`).
- **Deterministic & reversible:** `plan` produces a hash-anchored artifact (`planHash`) without touching disk. `apply` verifies every file hash transactionally and records `.rebadge/ledger.json` so `undo` restores the working tree byte-identically.
- **Protects what must stay intact:** Preserves `LICENSE`, copyright/attribution lines, `CHANGELOG.md`, lockfiles, generated/minified artifacts, and binary files. Ambiguous external URLs, domains, emails, and CI secrets are grouped into **review clusters** so you decide once per cluster.
- **Honest advisories (`rebadge doctor`):** Surfaces 17 structured advisories — including runtime state paths (`~/.oldname`), OS bundle IDs, URL schemes, code-signing feeds, OAuth clients, CI secrets, and raster/SVG assets — with explicit `needsHuman: true` markers for identity-class decisions.
- **Upstream sync + Radar (`rebadge sync`):** Replays your `rebadge.jsonc` and `.rebadge/decisions.jsonc` onto upstream commits in a throwaway worktree, merges the already-rebranded snapshot so git only sees real feature changes, and runs **Radar** to catch newly introduced upstream URLs/domains/packages.
- **Agent-native & zero-redundancy:** Frozen JSON Contract v1 (`--json`), paged token-cheap review queues, a 17-tool stdio **MCP server** (`rebadge mcp`), a bounded **Semantic Handoff** packet (`rebadge handoff` / `rebadge_handoff`) that surfaces only what deterministic rewriting cannot decide, and a portable agent skill pack ([`skills/rebadge/SKILL.md`](skills/rebadge/SKILL.md)).
- **Safe on untrusted repos:** Zero repo code execution, strict repo-root path/symlink confinement, ReDoS policy linting, ANSI escape sanitization, and zero network telemetry.

---

## 60-Second Quick Start

```bash
# 1. Zero-config dry-run plan on any repository (writes nothing)
npx rebadge "Acme Cloud" "North Star"

# 2. Initialize durable config + inspect advisories
rebadge init --from "Acme Cloud" --to "North Star"
rebadge doctor

# 3. Build a plan, review & decide any open clusters
rebadge plan
rebadge review list
rebadge decide <clusterId> --as protect --reason "Keep upstream docs URL"

# 4. Apply transactionally (with optional lockfile regeneration) and verify
rebadge apply --regenerate
rebadge verify

# Need to revert? Restores files & renames byte-identically:
rebadge undo
```

---

## Using with AI Agents (MCP + Skill Pack)

Point any MCP-compatible coding agent (Claude Code, Codex, Cursor, Windsurf, etc.) at `rebadge mcp`:

```json
{
  "mcpServers": {
    "rebadge": {
      "command": "npx",
      "args": ["-y", "rebadge", "mcp"]
    }
  }
}
```

Include [`skills/rebadge/SKILL.md`](skills/rebadge/SKILL.md) automatically by installing globally (`npm i -g rebadge` installs to `~/.agents/skills/rebadge` and links into detected agents; manage anytime via `rebadge skills status|install|uninstall`, or sync into projects with `npx skills sync -y`). You can also generate a repo-local guide with `rebadge agent-docs`. See [`docs/agent-guide.md`](docs/agent-guide.md) for the complete MCP tool catalog, `--json` contract, and CI exit codes.

---

## Upstream Sync Workflow

```bash
# Anchor upstream baseline once after initial rebrand
rebadge sync init --ref upstream/main

# Inspect incoming upstream changes and flag new external identifiers
git fetch upstream
rebadge sync status --ref upstream/main
rebadge sync radar --ref upstream/main

# Replay your rebrand onto upstream and merge cleanly
rebadge sync run --ref upstream/main
```

---

## Architecture

`rebadge` follows a strict **functional core, imperative shell** monorepo design:

| Package | Responsibility |
| --- | --- |
| [`@rebadge/core`](packages/core) | Zero-I/O pure domain model: names, Trie matcher, classifier, policy engine, clusters, hashing |
| [`@rebadge/presets`](packages/presets) | Built-in ecosystem presets, 17-entry advisory catalog, Zod schemas & frozen JSON Schemas v1 |
| [`@rebadge/engine`](packages/engine) | Confined VFS, Git VCS, `plan` / `apply` / `undo` / `verify` / `evaluate`, `sync` engine |
| [`@rebadge/adapters`](packages/adapters) | Format-preserving AST/structured adapters (`node`, `electron`, `expo`, `docker`, `github-actions`) |
| [`@rebadge/cli`](packages/cli) | Human & `--json` CLI commands, exit codes `0`–`6`, terminal sanitization |
| [`@rebadge/mcp`](packages/mcp) | Sandboxed stdio MCP server (17 tools, 5 resources, 4 prompts) |
| [`rebadge`](packages/rebadge) | Unscoped meta-package and `rebadge` CLI binary |

---

## Documentation

- [Core Concepts](docs/concepts.md) — Name model, surfaces, policy precedence, clusters, `planHash`, advisories, sync
- [Cookbook](docs/cookbook.md) — Recipes for pnpm monorepos, Next.js, Vite+React, Electron, Expo, Python, Rust Cargo, and upstream sync
- [Agent Guide](docs/agent-guide.md) — MCP setup, JSON Contract v1, CI exit codes, skill pack
- [Advisory Reference](docs/advisories.md) — All 17 `rebadge doctor` advisories and remediations
- [Error & Exit Code Reference](docs/errors.md) — All 23 `RebadgeErrorCode` values and exit codes `0`–`6`
- [Security & Threat Model](docs/security.md) — Untrusted repo defenses, ReDoS policy, path/symlink confinement
- [API Stability & Platform Matrix](docs/api-stability.md) — `0.x` stability levels, migration policy, Linux/macOS/Windows support
- [Release Checklist](docs/release-checklist.md) — SBOM, provenance dry-run, and release verification
- [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

---

## License

MIT © 2026 Kusal Darshana — see [LICENSE](LICENSE).
