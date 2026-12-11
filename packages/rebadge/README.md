# rebadge

Rebrand cloned third-party codebases safely, deterministically, and keep forks in sync with upstream.

## Install

```bash
npm i -g rebadge
```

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
