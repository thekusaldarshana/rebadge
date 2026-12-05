---
title: TypeScript on Node, monorepo, ESM
status: proposed
updated: 2026-12-05
---

# ADR-0001: TypeScript on Node, monorepo, ESM

## Context
The tool targets repos in the JS/TS ecosystem first (T3 Code family, Next/Vite/Electron/Expo), is distributed via
`npx`, and must be agent-friendly (JSON, MCP). Kusal reads and maintains TypeScript. Candidate alternatives: Rust (fast,
single binary, Kusal is learning it) or Go.

## Decision
TypeScript (strict) on Node LTS, ESM only, pnpm workspace with the packages in [02-architecture](../02-architecture.md).
Publish via npm; `npx` as the primary install path.

## Alternatives considered
- **Rust single binary**: better raw speed and distribution, but the JS ecosystem expects `npx`, the MCP SDKs and JSON
  schema tooling are most mature in TS, structured-edit libraries for JSONC are easier, and Kusal's fluency/maintenance
  cost is lower in TS. Performance budgets (3k files < 5 s) are comfortably reachable in Node.
- **Go**: similar tradeoffs, less ecosystem fit.
- **Plain JS (like `rebrand.mjs`)**: rejected; the model needs types to stay correct.

## Consequences
- Fast iteration, shared types between CLI, library and MCP, schemas derived from types.
- Raw throughput limited by Node; mitigate with worker pool if benchmarks demand (decision in P2).
- A Rust port of the hot path stays possible later because `core` is pure and I/O-free.
- Revisit if G1 shows performance or distribution problems.
