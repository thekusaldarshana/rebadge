# Contributing to rebadge

Thank you for contributing to **rebadge**!

## Source of truth

`plans/` is the source of truth for project intent, architecture, and progress:

- Start at [`plans/plan.md`](plans/plan.md) for the status board and knowledge map.
- Read [`plans/AGENT-PROTOCOL.md`](plans/AGENT-PROTOCOL.md) for task workflow and plan hygiene rules.
- Read [`plans/12-engineering-standards.md`](plans/12-engineering-standards.md) for coding standards and the "knowledge lives in data" rule.

## Development setup

Requirements: Node.js >= 22 and pnpm >= 10.

```bash
pnpm install --ignore-scripts
pnpm check
```

## Key commands

| Command | Purpose |
| --- | --- |
| `pnpm check` | Full gate: plans-check, suppressions, boundaries, deps, lint, format, typecheck, build, unit tests |
| `pnpm test` | Run unit and property tests |
| `pnpm test:corpus` | Run conformance and corpus integration tests |
| `pnpm test:coverage` | Run unit tests with V8 coverage |
| `pnpm bench` | Run performance benchmarks |
| `pnpm plans:check` | Validate `plans/` frontmatter, links, task grammar, and board counts |

## Core rules

1. **Universal OSS first.** Never hardcode project-specific rules, brand names, or paths in source code.
2. **Knowledge lives in data.** File roles, protected path globs, binary extensions, reference classifiers, and advisories belong in `packages/presets`, never in `packages/core`.
3. **Pure core.** `packages/core` has zero I/O, zero Node built-ins, zero clock/random/env access.
4. **Target repo is untrusted input.** Static analysis only — never execute or import code from a repository being rebranded.
5. **No suppressions.** No `any`, no `@ts-ignore`, no lint-disable comments. Keep files under 800 lines.
6. **Document every dependency** in [`docs/dependencies.md`](docs/dependencies.md).
