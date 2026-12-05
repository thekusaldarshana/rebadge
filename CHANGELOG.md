# Changelog

All notable changes to `rebadge` are documented in this file.

## [0.1.0] - Unreleased (Pre-Release Candidate)

### Added
- **Pure Domain Core (`@rebadge/core`):**
  - Structured `Name` & `BrandSpec` model generating all 11 standard casing styles (`StyleId`) with alias and override support.
  - Zero-dependency leftmost-longest, word-aligned Trie matcher (`> 25 MB/s` throughput on 10 MB text).
  - Surface & `FileKind` classifier, declarative specificity-ordered policy engine, static ReDoS validator (`validateSafeRegex`), semantic review cluster builder, and content-addressed hashing.
- **Engine & Transactional I/O (`@rebadge/engine`):**
  - Repository-confined VFS (`NodeFileSystem` + `MemoryFileSystem`) with path traversal, symlink escape/loop, and Windows reserved-name protection.
  - Deterministic `buildPlan`, hash-anchored transactional `applyPlan` with atomic rollback, byte-identical `undoPlan`, `verifyRebrand` (leftover, idempotence, collision, and adapter checks), and `evaluateOracle`.
  - Upstream Sync (`syncInit`, `syncStatus`, `syncRadar`, `syncRun`, `syncAbort`) with git-trailer state recovery, throwaway worktree snapshots, config-drift re-baselining, and fork-overlap conflict hotspot reporting.
- **Presets & Frozen JSON Contract v1 (`@rebadge/presets`):**
  - Built-in universal presets (`oss-attribution`, `node-monorepo`, `electron`, `expo`, `python`, `cargo`, `docker`, `github-actions`).
  - Data-driven 17-entry Advisory Catalog with explicit `needsHuman` flags on identity-class advisories.
  - Published Draft-2020-12 JSON Schemas (`config`, `decisions`, `plan`, `envelope`, `advisory`, `sync-state`) with CI compatibility tests.
- **Ecosystem Adapters (`@rebadge/adapters`):**
  - Format-preserving VFS adapters for `node`, `electron`, `expo`, `docker`, and `github-actions`.
- **CLI (`@rebadge/cli` & `rebadge`):**
  - Zero-config dry-run (`rebadge "Old" "New"`), `init`, `scan`, `doctor [ack]`, `plan`, `review [list|show]` (paged), `decide` (with `--dry-run`), `apply`, `verify`, `undo`, `explain`, `config explain`, `evaluate`, `schema`, `agent-docs`, `sync`, and `mcp`.
  - Stable exit codes (`0`–`6`), versioned `--json` v1 envelopes, terminal escape sanitization, and `NO_COLOR`/non-TTY hygiene.
- **Agent Surface (`@rebadge/mcp` & `skills/rebadge/`):**
  - Stdio MCP server exposing 13 annotated tools, 5 resources, and 3 prompts with repo-root sandboxing and mandatory `planHash` checks.
  - Portable agent skill pack (`skills/rebadge/SKILL.md` + references) and deterministic scripted-agent evaluation harness.
- **Conformance & Documentation:**
  - Universal invariants (`I1`–`I16`), seeded adversarial fixtures, 8-ecosystem permissive-licensed corpus, semantic mutation suite, and complete docs (`docs/concepts.md`, `docs/cookbook.md`, `docs/agent-guide.md`, `docs/security.md`, `docs/errors.md`, `docs/advisories.md`, `docs/api-stability.md`, `docs/release-checklist.md`).
