---
title: TypeScript on Node, monorepo, ESM
status: accepted
updated: 2026-12-06
---

# ADR-0001: TypeScript on Node, monorepo, ESM

## Context
The tool targets repos in the JS/TS ecosystem first (monorepos, Next/Vite/Electron/Expo, Node CLI/MCP workflows), is distributed via
`npx`, and must be agent-friendly (JSON, MCP). Kusal reads and maintains TypeScript today and plans to port the implementation to Rust later once the domain model, policy semantics, and corpus invariants are battle-tested on real repositories.

## Decision
TypeScript (strict) on Node 22+ LTS, ESM only, pnpm workspace with the packages in [02-architecture](../02-architecture.md) for v1.
Publish via npm; `npx` as the primary install path.

**Planned future evolution (Rust):** Once real-world usage stabilizes the model and corpus suite, a Rust port (single native binary / N-API hot path) is explicitly planned. Keeping `@rebadge/core` pure and I/O-free, and locking down deterministic plan hashes + the universal corpus/invariant suite, ensures the TypeScript implementation serves as an exact differential oracle for the future Rust rewrite.

## Alternatives considered
- **Rust single binary from day 1**: better raw speed and single-binary distribution, but slower initial iteration for JS/TS ecosystem adapters, JSONC surgical editing, and MCP tooling. Deferred to a planned v2/native port rather than rejected.
- **Go**: similar tradeoffs, less ecosystem fit.
- **Plain JS**: rejected; the model needs strict types to stay correct.

## Consequences
- Fast iteration, shared types between CLI, library and MCP, schemas derived from types.
- Raw throughput stays well within budget (3k files < 1 s, 10 MB matcher > 100 MB/s with the compressed-alphabet Aho-Corasick DFA).
- A clean Rust port of `@rebadge/core` (and ultimately the CLI) is straightforward later because `core` is pure, zero-dependency, and backed by executable invariants and JSON Contract v1.
