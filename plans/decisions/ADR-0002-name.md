---
title: Name and packaging
status: accepted
updated: 2026-12-05
---

# ADR-0002: Name and packaging

## Context
`rebrand` and `mask` are taken on npm. The name should be short, typeable, memorable, available on npm, and describe the
job: same engine, different brand.

## npm and GitHub availability (checked 2026-12-05)

| Free | Taken |
| --- | --- |
| `rebadge`, `@rebadge/*`, `github.com/thekusaldarshana/rebadge` | `rebrand`, `mask`, `rebranding`, `reskin`, `refork`, `transmute`, `reflag`, `repaint`, `relabel`, `respin`, `molt`, `nomen`, `moniker`, `remold`, `transfigure`, `metamorph`, `chameleon`, `livery`, `insignia`, `nominate` |

## Decision
**`rebadge`.** "Rebadging" is the established term for selling the same product under a different brand: it describes
the job ("same engine, new brand") precisely and is distinct from theming.

- **License:** MIT.
- **Repository:** `https://github.com/thekusaldarshana/rebadge` (Kusal's personal GitHub).
- **CLI binary:** `rebadge`
- **Config / state:** `rebadge.config.jsonc`, `rebadge.decisions.jsonc`, `.rebadge/`.
- **Packages:** `rebadge` (unscoped CLI + library meta-package for `npx rebadge`) and `@rebadge/*` scoped packages
  (`@rebadge/core`, `@rebadge/presets`, `@rebadge/engine`, `@rebadge/adapters`, `@rebadge/cli`, `@rebadge/mcp`, plus
  private `@rebadge/testkit`).
- **Philosophy:** Universal open-source tool first; never hardcode project-specific rules.

## Alternatives considered
Runners-up: `forkshift`, `reforge`, `sigil`; scoped-only publishing (`@thekusaldarshana/rebadge`) hurts `npx` ergonomics.

## Consequences
- Accepted by Kusal on 2026-12-05.
- Domain and trademark check deferred to G2 pre-publish checklist; npm publish deferred until Kusal explicitly approves.
