---
title: Phase 4, Adapters and advisories
status: done
updated: 2026-12-05
---

# Phase 4: Adapters and advisories

Back to [plan](../plan.md). Design: [06-ecosystem-adapters](../06-ecosystem-adapters.md), [07-advisories](../07-advisories.md).

**Goal:** ecosystem-aware correctness (node, electron, expo, docker, github-actions) and honest warnings about what a
codemod cannot fix, via `doctor`.

**Exit criteria:** each adapter has fixtures and passes the invariant suite; `doctor` produces the brand surface map and
advisories on every fixture and on the pinned High Spire inputs; advisory catalog is data; identity-class advisories are
flagged `needs-human`.

## Tasks

- [x] P4.01 Adapter interface, detection with evidence, file-role plumbing, structured-vs-text edit rule; dependency decision for formatting-preserving JSONC/YAML/TOML edits (ADR) (2026-12-05)
  - depends: P3.03
  - Done when: a stub adapter exercises every hook; the parser decision is recorded; edits from adapters flow through the same `Edit` type.

- [x] P4.02 `node` adapter: manifest fields, workspace scope consistency (deps, `workspace:*`, tsconfig paths, import specifiers), `.npmrc`/workspace file roles (2026-12-05)
  - depends: P4.01
  - Done when: fixture pnpm monorepo rebrands with consistent scopes and imports (I7 passes); typecheck oracle passes on the fixture.

- [x] P4.03 Lockfile handling for npm/pnpm/yarn: detection, never text-edit, `regenerate` with exact command, post-check consistency (2026-12-05)
  - depends: P4.02, P2.11
  - Done when: I14 passes; verify flags a stale lockfile; command text correct per package manager.

- [x] P4.04 `electron` adapter: appId, productName, artifactName, protocols, publish/update config; advisories wired (2026-12-05)
  - depends: P4.01
  - Done when: fixture rebrands correctly; `bundle-identity`, `url-scheme`, `update-feed-and-signing` advisories fire with evidence.

- [x] P4.05 `expo`/react-native adapter: app config fields, scheme, bundle identifier/package, native project files (Info.plist, AndroidManifest, gradle, Xcode project names) with careful rename handling (2026-12-05)
  - depends: P4.01
  - Done when: fixture Expo app rebrands consistently; native renames pass I7/I8; EAS project IDs flagged as external.

- [x] P4.06 `docker` and `github-actions` adapters: image/service/label names, workflow names; secrets/vars names routed to review; registry paths external (2026-12-05)
  - depends: P4.01
  - Done when: fixtures pass; secret names never auto-rewritten.

- [x] P4.07 Advisory catalog schema, rule language over surfaces/adapter signals/patterns, engine, acknowledgement persistence in decisions file (2026-12-05)
  - depends: P3.04, P4.01
  - Done when: catalog entries from 07 load from data; `doctor ack` persists with provenance; stale acknowledgements reported.

- [x] P4.08 Runtime-state detection (home-dir joins, XDG, `app.getPath`, `%APPDATA%`, storage keys, DB names) and env-var prefix advisories with remediation snippets (TS/Node first) (2026-12-05)
  - depends: P4.07
  - Done when: High Spire pinned tree reports `~/.akeru`-style paths and env prefixes with evidence; snippets are proposals only, never auto-applied.

- [x] P4.09 `doctor` command: brand surface map before, verification of advisories after; JSON contract; exit code 6 on open action advisories (2026-12-05)
  - depends: P4.07, P3.11
  - Done when: runs without config on any repo; output documented; contract tests pass.

- [x] P4.10 Binary and SVG brand-asset advisories; generated/minified file advisories; license-and-attribution summary of what was preserved (2026-12-05)
  - depends: P4.07
  - Done when: wordmark SVG fixture is rewritten as text *and* flagged for visual review; binaries listed by name; summary matches protected spans.
