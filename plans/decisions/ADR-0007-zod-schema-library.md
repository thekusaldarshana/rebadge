---
title: ADR-0007 Schema validation and JSON Schema generation with Zod v4
status: proposed
updated: 2026-12-05
---

# ADR-0007: Schema validation and JSON Schema generation with Zod v4

## Context

`rebadge` requires strict runtime validation for user configuration (`rebadge.jsonc`), durable decision records (`.rebadge/decisions.jsonc`), canonical plan artifacts, advisories, scorecards, and the stable v1 JSON CLI/MCP envelope — plus draft-2020-12 JSON Schemas for editor autocompletion (`$schema`) and contract testing.

## Decision

Use **Zod v4** (`zod`) as the single source of truth in `@rebadge/presets` (`packages/presets/src/schemas.ts`), with `.strict()` object schemas to reject unknown keys and `z.toJSONSchema()` to generate all JSON Schema files directly from the runtime validators.

## Alternatives considered

- **Ajv + hand-authored JSON Schema:** separates TypeScript types from schema definitions, risking drift and requiring extra codegen tooling.
- **Valibot / TypeBox:** capable alternatives, but Zod v4 includes first-party `z.toJSONSchema()`, rich path-level error reporting, zero transitive dependencies, and broad TypeScript ecosystem familiarity.

## Consequences

- **Good:** Single source of truth for TypeScript types, runtime validation, and published JSON Schemas; strict unknown-key rejection prevents silent typos in config.
- **Bad:** Small runtime dependency footprint in `@rebadge/presets` (acceptable and documented in `docs/dependencies.md`; `@rebadge/core` stays zero-dependency).
- **Follow-ups:** Publish generated `.schema.json` files under `packages/presets/schemas/` and add contract compatibility tests in CI.
