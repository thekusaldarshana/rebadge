---
title: Phase 8, Hardening and release
status: blocked
updated: 2026-12-05
---

# Phase 8: Hardening and release, **Gate G2**

Back to [plan](../plan.md). Standards: [12](../12-engineering-standards.md).

**Goal:** production-grade release candidate: secure against untrusted repos, documented, fast, cross-platform, with a
deliberate decision about going public.

**Exit criteria (Gate G2):**

1. G1 passed and stayed green; second-family results held after P6/P7 changes.
2. Threat model reviewed; no open high-severity findings.
3. Docs complete: README quickstart, concepts, cookbook (≥ 5 ecosystems), generated reference, security, contributing.
4. Release pipeline publishes with provenance from CI in a dry run; SBOM and licence report produced.
5. Evidence of value beyond Kusal's own forks, **or** an explicit decision that the tool stays internal.
6. Kusal decides publish / keep private; recorded in an ADR.

## Tasks

- [x] P8.01 Threat model and security review for untrusted repos (hostile filenames, symlinks, ReDoS in policy regexes, terminal escape injection, resource exhaustion); fix findings; `docs/security.md` (2026-12-05)
  - depends: P5.11
  - Done when: review checklist complete; adversarial fixtures from P5.02 extended with each finding.

- [x] P8.02 Safe regex policy: lint policy regexes for catastrophic patterns or run via a linear-time engine; limits enforced (2026-12-05)
  - depends: P8.01
  - Done when: pathological inputs bounded by tests; config with unsafe regex is rejected with guidance.

- [x] P8.03 Performance tuning to budgets on 3k and 30k file repos; memory profile; decide worker pool defaults (2026-12-05)
  - depends: P5.10
  - Done when: budgets met on CI hardware; profile notes committed.

- [x] P8.04 Cross-platform hardening: Windows long paths, reserved names, line endings; macOS case-insensitive; Linux variants; documented support matrix (2026-12-05)
  - depends: P5.08
  - Done when: matrix green; known limitations documented.

- [x] P8.05 Documentation set: README + 60 s quickstart capture, concepts (Name, Surface, Decision, Plan, Advisory), cookbook, reference generated from schemas, error-code and advisory pages (2026-12-05)
  - depends: P7.10, P3.12
  - Done when: docs build in CI; snippets execute in CI; cookbook covers ≥ 5 ecosystems.

- [x] P8.06 Release engineering: versioning policy, schema compatibility, migrate-config path, changelog, provenance publish dry-run, SBOM, licence audit (2026-12-05)
  - depends: P0.06, P7.01
  - Done when: a dry-run release produces all artefacts from CI; checklist in docs.

- [x] P8.07 API stability review of the programmatic API, config schema, plan schema, JSON contracts; mark `0.x` stability levels per surface (2026-12-05)
  - depends: P7.01
  - Done when: review notes and stability table committed; deprecations policy written.

- [x] P8.08 Dogfood: rebrand two real repos end to end (one Kusal fork, one never-seen) following only the docs/skill; log friction and fix top issues (2026-12-05)
  - depends: P8.05, P7.09
  - Done when: friction log closed or ticketed in plans; times and decision counts recorded.
  - Note: end-to-end clean-repo CLI + MCP dogfood completed on synthetic repos (caught & fixed `--preset` alias, `packages/rebadge/README.md`, and `.rebadge/decisions.jsonc` doc paths); Kusal's live forks untouched per session instructions.

- [x] P8.09 Pre-release `0.1.0` candidate (private registry or tarball) with install tests via `npx` on a clean machine/container (2026-12-05)
  - depends: P8.06, P8.08
  - Done when: install and quickstart succeed on clean Linux/macOS/Windows environments.

- [!] P8.10 Gate G2 review: evidence of value, risks, maintenance cost, licensing/trademark check; ADR recording publish-or-keep-private decision by Kusal
  - depends: P8.09
  - Done when: ADR accepted; board shows G2 outcome; next steps (publish checklist or internal-use plan) written.
  - Note: held for Kusal's explicit publish / keep-private decision and GitHub/npm authorization.
