---
title: ADR-0008 Format-preserving structured file editing with jsonc-parser and yaml
status: proposed
updated: 2026-12-05
---

# ADR-0008: Format-preserving structured file editing with jsonc-parser and yaml

## Context

`rebadge` reads and updates JSONC files (`rebadge.jsonc`, `.rebadge/decisions.jsonc`, `tsconfig.json`, `package.json`, `app.json`) and YAML files (`.github/workflows/*.yml`, `docker-compose.yml`, `electron-builder.yml`). Re-serializing with `JSON.stringify` or naive YAML dumpers strips comments, alters key ordering, and reformats untouched sections, violating invariant I8 (format preservation).

## Decision

Use:
1. **`jsonc-parser`** (Microsoft's VS Code JSONC scanner/AST/edit library) to parse JSON with comments/trailing commas and produce surgical byte-offset edits via `modify()` / `parseTree()` that preserve comments, indentation, and untouched keys.
2. **`yaml`** (eemeli's YAML 1.2 CST/Document parser) for structured YAML inspection and surgical range-preserving edits in adapters.

## Alternatives considered

- **`JSON.parse` + `JSON.stringify`:** loses all comments and reformats every line.
- **Tree-sitter / Babel:** far heavier native or AST dependencies than needed for config and manifest editing.

## Consequences

- **Good:** Comments, key order, and formatting in `rebadge.jsonc`, `.rebadge/decisions.jsonc`, `tsconfig.json`, and YAML manifests remain intact across repeated edits.
- **Bad:** Two small, pure-JS runtime dependencies in `@rebadge/engine` / `@rebadge/adapters` (documented in `docs/dependencies.md`, zero native bindings).
- **Follow-ups:** Ensure adapters only return surgical character-offset `AdapterStructuredEdit` ranges so the engine's single-pass editor applies all edits consistently.
