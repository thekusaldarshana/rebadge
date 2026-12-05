# Dependencies

Every third-party dependency in `rebadge` must be justified here and verified by `pnpm check:deps`.
See [Engineering Standards](../plans/12-engineering-standards.md#dependencies-policy).

## Runtime dependencies

| Package | License | Used by | Why not write it | Security & maintenance posture |
| --- | --- | --- | --- | --- |
| `zod` | MIT | presets, engine, cli, mcp | Industry-standard TypeScript schema validation with built-in `z.toJSONSchema()` (v4) so one schema drives runtime validation, types, and published JSON Schemas. | Zero transitive deps, active maintenance, no install scripts. |
| `jsonc-parser` | MIT | engine, adapters | Microsoft's battle-tested JSONC scanner/parser/edit-calculator that preserves comments and formatting precisely. | Zero transitive deps, maintained by VS Code team, no install scripts. |
| `picomatch` | MIT | engine | Fast, POSIX-consistent, ReDoS-resistant glob matching for path/policy rules. | Zero transitive deps, widely audited, no install scripts. |
| `yaml` | ISC | adapters | Full CST/AST YAML parser (`yaml` v2) supporting comment- and formatting-preserving edits on `pnpm-workspace.yaml`, Docker Compose, and GitHub Actions files. | Zero transitive deps, active maintenance, no install scripts. |
| `@modelcontextprotocol/sdk` | MIT | mcp | Official Model Context Protocol TypeScript SDK implementing stdio transport, tool/resource/prompt schemas, and protocol framing. | Official Anthropic/MCP org SDK, no install scripts. |

## Development dependencies

| Package | License | Why |
| --- | --- | --- |
| `typescript` | Apache-2.0 | Strict TypeScript type-checking and project references. |
| `@types/node` | MIT | Type definitions for Node.js built-in modules (`node:fs`, `node:crypto`, etc.). |
| `tsdown` | MIT | Fast Rolldown-based ESM + `.d.ts` package bundler. |
| `oxlint` | MIT | Fast zero-config TypeScript/JS linter. |
| `oxfmt` | MIT | Fast code formatter aligned with Oxlint. |
| `vitest` | MIT | Fast TypeScript-native unit, property, and corpus test runner. |
| `@vitest/coverage-v8` | MIT | Native V8 code coverage reporting for Vitest. |
| `fast-check` | MIT | Property-based testing with automatic counterexample shrinking for core invariants. |
| `@changesets/cli` | MIT | Semver versioning and changelog management across workspace packages. |
