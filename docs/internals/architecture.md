# Architecture summary (internals)

Full specification: [`plans/02-architecture.md`](../../plans/02-architecture.md).

`rebadge` follows a **functional core, imperative shell** architecture across a pnpm workspace:

- `@rebadge/core`: Pure domain model (Name algebra, Unicode tokenizer, leftmost-longest matcher, style-preserving substitution, classifiers, policy engine, clustering, pure invariants). Zero I/O.
- `@rebadge/presets`: Versioned data bundles (policy catalogs, protected paths, binary extensions, advisory catalog, adapter role maps) and Zod-derived JSON Schemas.
- `@rebadge/engine`: Imperative shell with injected ports (`FileSystem`, `Vcs`, `Clock`, `Random`, `Env`, `Process`, `Reporter`), VFS confinement, inventory, scan, plan artifact, transactional apply, ledger/undo, verify, regenerate, upstream sync, and evaluation runner.
- `@rebadge/adapters`: Data-driven ecosystem adapters (`node`, `electron`, `expo`, `docker`, `github-actions`) operating strictly via the engine VFS.
- `@rebadge/cli`: Human and JSON CLI shell with progressive disclosure, exit codes `0..6`, and `next:` hints.
- `@rebadge/mcp`: MCP stdio server wrapping the same engine API with read-only/destructive annotations and repo-root path sandboxing.
- `rebadge`: Unscoped meta-package for `npx rebadge` and programmatic imports.
- `@rebadge/testkit`: Private universal invariant suite (I1–I16), adversarial fixture builders, corpus runner, parity harness, and agent eval harness.

Boundaries are mechanically enforced by `pnpm check:boundaries` (`scripts/check-boundaries.mjs`).
