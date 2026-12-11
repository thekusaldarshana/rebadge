# rebadge

Rebrand cloned third-party codebases safely, deterministically, and keep forks in sync with upstream.

## Install

```bash
npm i -g rebadge
```

Global install automatically installs the bundled `rebadge` agent skill into `~/.agents/skills/rebadge` and links it into any detected coding agents on your machine (Claude Code, Codex, Gemini/Antigravity, OpenCode, Cursor, Windsurf, Copilot). Set `REBADGE_SKIP_SKILL_INSTALL=1` to skip auto-install, or manage it explicitly anytime:

```bash
rebadge skills status
rebadge skills install --global     # or --project / --agent claude-code,codex
rebadge skills uninstall --global
```

Projects that depend on `rebadge` can also sync the bundled skill via `npx skills sync -y`.

## Quick Start

```bash
# Zero-config dry-run preview (writes nothing)
npx rebadge "Acme Cloud" "North Star"

# Initialize config, inspect advisories, plan, apply, verify
rebadge init --from "Acme Cloud" --to "North Star"
rebadge doctor
rebadge plan
rebadge review list
rebadge apply --regenerate
rebadge verify
rebadge handoff --json  # bounded semantic handoff for AI agents/humans
```

## MCP Server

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

## Documentation

Full documentation, ecosystem cookbooks, advisory playbooks, error codes, and security model live in the repository at <https://github.com/thekusaldarshana/rebadge>.

## License

MIT © 2026 Kusal Darshana
