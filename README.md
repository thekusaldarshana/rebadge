# rebadge

A production-grade, agent-friendly CLI, library, and MCP server that rebrands cloned third-party codebases safely and keeps forks in sync with upstream.

- **Name model, not a regex list:** models brands as structured word sequences and compiles all surface forms into one leftmost-longest, word-aligned matcher.
- **Deterministic & reversible:** separates `plan` (hash-anchored artifact) from transactional `apply` and byte-identical `undo`.
- **Protects what must stay intact:** licenses, attribution, changelogs, upstream URLs, emails, and third-party identifiers are protected or queued for review instead of silently overwritten.
- **Honest advisories:** `rebadge doctor` surfaces runtime state paths (`~/.oldname`), bundle IDs, URL schemes, signing/update configs, CI secrets, and binary wordmark assets that no codemod can safely fix alone.
- **Upstream sync + radar:** transforms upstream snapshots first and merges second so git only sees your real changes, while flagging newly introduced external identifiers.
- **Agent-native:** versioned `--json` contracts, paged cluster review, MCP server (`rebadge mcp`), and an agent skill pack.
- **Zero telemetry:** no network calls, no analytics.

## Quick start

```bash
# Dry-run plan on any repository
npx rebadge "Old Brand" "New Brand"

# Or initialize a config file, review open clusters, apply, and verify
rebadge init --to "New Brand"
rebadge plan
rebadge review
rebadge apply
rebadge verify
```

## License

MIT — see [LICENSE](LICENSE).
