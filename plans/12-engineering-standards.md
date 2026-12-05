---
title: Engineering standards
status: draft
updated: 2026-12-05
---

# Engineering standards

Back to [plan](plan.md). Kusal's bar: industry-grade production quality, software-engineering best practices, no toy
shortcuts, **no hardcoding of configurable things**.

## Knowledge lives in data

The single most important rule here. Classify every value before writing it:

| Class | Test | Home |
| --- | --- | --- |
| **Constant** | Would a reasonable user *never* want to change it, and does it follow from the domain (Unicode, schema version, exit code numbers, protocol names)? | code, named, documented |
| **Knowledge / policy** | Is it a fact about the world or a judgement that evolves (binary extensions, license filenames, lockfile names, "this URL looks external", advisory wording, adapter file roles, default protected paths)? | **presets**: versioned data, schema-validated, overridable |
| **Project value** | Is it specific to the repo being rebranded (names, domains, protected URLs, decisions, oracle command)? | **repo config / decisions file** |

Mechanics that make this enforceable rather than aspirational:

1. `packages/core` has an import-boundary lint (no `fs`, `path`, `os`, `process`, `child_process`, `net`) **and** a
   "knowledge literal" check: a CI script that fails on string/regex literals matching known catalogs (file extensions
   lists, `LICENSE`, `CHANGELOG`, `node_modules`, common domains) outside `presets/` and `testkit/`. The catalog of
   forbidden literals is itself data.
2. Defaults are *present in presets and documented*, never implicit. `explain` can say "this decision came from
   preset `oss-attribution` rule `protect-license-files`".
3. Every built-in default is overridable from config. A PR adding a default must add the override test.
4. User-facing messages live in a message catalog keyed by code (one place to review wording, future i18n), not in
   inline strings scattered across logic.
5. Code review checklist item: "Is there a list or pattern in this diff that someone might reasonably want to change?"

## Language, runtime, build

- TypeScript (strict), ESM only. `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `noImplicitOverride`, `verbatimModuleSyntax`.
- Node: current LTS and the one active at release (CI matrix); minimum chosen in P0 (`engines`).
- pnpm workspaces. Build with a fast bundler (tsdown/tsup class), emit ESM + `.d.ts`. Publish provenance via
  GitHub Actions OIDC.
- No `any`, no `as unknown as`, no non-null assertions in `core`. Untrusted input (config, plan, JSON from disk) is
  parsed by a schema, never cast.

## Quality gates

- Lint + format (candidate toolchains decided in P0.04: Oxlint+Oxfmt consistent with Kusal's other repos, or Biome).
  **Zero suppression comments** policy, enforced by a script, as in High Spire.
- Files < 800 lines; functions small and named for domain concepts; comments describe usage, not narrate lines.
- Architecture boundaries enforced (dependency-cruiser or equivalent) in CI.
- Test strategy per [11](11-testing-and-conformance.md). A change is not done without the test that would have caught
  its absence.
- Conventional commits; changesets for versioning; one concern per PR.
- `plans-check` and docs checks in CI ([ADR-0006](decisions/ADR-0006-plans-as-executable-state.md)).

## Dependencies policy

- Minimal runtime dependencies; each justified in `docs/dependencies.md` with: why not write it, maintenance health,
  license, size, transitive count, security posture. Reviewed on every addition.
- Candidates needing explicit decisions (ADRs when decided): schema library; JSONC/YAML/TOML parsers that preserve
  formatting; glob library; Aho-Corasick or custom matcher; MCP SDK; CLI framework (or none).
- No install/postinstall scripts. Lockfile committed. `pnpm audit`/OSV scan and license check in CI. SBOM at release.
- Prefer platform APIs (`node:fs/promises`, `node:child_process` with argument arrays, `node:util.parseArgs`) when adequate.

## Security

The *target repository is untrusted input*:

- Static analysis only: never run, import or evaluate code, configs or hooks from the target. `oracle` and
  `regenerate` commands are user-configured, explicit and shown before running.
- Path safety at the VFS: resolve against root, reject traversal, don't follow symlinks out of root, guard against
  zip-slip-like names and reserved Windows names.
- No shell: `execFile` with arrays; sanitise anything from the repo before it reaches a process or a terminal
  (escape control characters in rendered snippets).
- No network by default; any network check (registry availability) is an explicit flag behind a port.
- Config cannot execute code ([ADR-0005](decisions/ADR-0005-declarative-config-only.md)).
- Resource limits: max file size, max total bytes, max occurrences before degrading to summary; regex timeouts / no
  catastrophic patterns (policy regexes are linted for ReDoS or run via a safe engine).
- Threat model written and reviewed in P8 (document `docs/security.md`).

## Reliability

- Typed error codes with remediation; no thrown strings; no swallowed errors.
- Transactional apply with fault-injection tests; undo tested.
- Deterministic and idempotent by construction; invariants prove it.
- Structured logging events via `Reporter`; verbose mode shows decisions; no secrets in logs.

## Observability for maintainers

`--verbose` and `explain` expose policy traces. Scorecards from `evaluate` track quality over time. Telemetry: **none**
(no network, no analytics). Say so in the README.

## Documentation standards

- README quickstart, concepts, cookbook, reference (generated from schemas), security, contributing, architecture
  summary, ADR index. Docs split by audience like High Spire's `docs/` (user / internals).
- Each CLI error code and advisory id has a docs page (generated skeleton + hand-written remediation).
- Docs are tested where possible (snippets run in CI; schema reference generated).

## Release management

- Semver. The JSON contracts and config/plan schemas have their own `schemaVersion` with compatibility tests.
- Pre-1.0: breaking changes allowed but need a changeset note and a `migrate-config` path.
- Release checklist: conformance + corpus green, scorecards stored, docs built, SBOM, provenance, tag, changelog.

## Definition of done (any task)

- [ ] Behaviour implemented in the right package, boundaries respected
- [ ] No new hardcoded knowledge (or it is data with an override test)
- [ ] Tests: unit/property for logic; fixture/golden for surfaces; invariants still pass
- [ ] Lint, types, boundary checks pass
- [ ] Errors typed, messages in the catalog, `explain`/trace updated if decisions changed
- [ ] Docs (reference + concept page if new vocabulary) updated
- [ ] Plans updated per [AGENT-PROTOCOL](AGENT-PROTOCOL.md); SIGNIFICANT changes have a Patch Note in `MAINTAINER_LOG.md`

## Learning mode (Kusal)

Kusal is building reading fluency in TS/JS and wants to be able to interrogate every change. Code in `core` favours
small pure functions, descriptive names and short usage comments; non-obvious patterns (Aho-Corasick, branded types,
discriminated unions, schema-derived types) get a teachable-moment offer per the global Learning Journal protocol.
