# @rebadge/mcp

Model Context Protocol (MCP) stdio server for [`rebadge`](https://github.com/thekusaldarshana/rebadge), exposing read-only planning/inspection/handoff tools, comment-preserving config/decision tools, hash-anchored transactional apply/undo tools, resources, and prompts for AI coding agents.

## Usage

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

## License

MIT
