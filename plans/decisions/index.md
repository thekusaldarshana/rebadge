---
title: Decision records
status: active
updated: 2026-12-05
---

# Decision records (ADRs)

Back to [plan](../plan.md). One file per decision, immutable once `accepted`; to change one, add a new ADR that
supersedes it and mark the old one `superseded by ADR-NNNN`. Statuses: `proposed` → `accepted` | `rejected` | `superseded`.
Only Kusal accepts ADRs that are SIGNIFICANT under the Maintainer Protocol (all of these are).

| ADR | Title | Status |
| --- | --- | --- |
| [0001](ADR-0001-typescript-node.md) | TypeScript on Node, monorepo, ESM | proposed |
| [0002](ADR-0002-name.md) | Name and packaging | accepted |
| [0003](ADR-0003-name-model-not-regex-list.md) | Model brands as Names with a leftmost-longest matcher, not a regex rule list | proposed |
| [0004](ADR-0004-plan-artifact.md) | Plan artifact: deterministic, hash-anchored, apply only from a plan | proposed |
| [0005](ADR-0005-declarative-config-only.md) | Declarative config only; no executable config | proposed |
| [0006](ADR-0006-plans-as-executable-state.md) | Plans are executable state, linted in CI | proposed |
| [0007](ADR-0007-zod-schema-library.md) | Schema validation and JSON Schema generation with Zod v4 | proposed |
| [0008](ADR-0008-format-preserving-parsers.md) | Format-preserving structured file editing with jsonc-parser and yaml | proposed |

Template for new ADRs:

```
---
title: ...
status: proposed
updated: YYYY-MM-DD
---
# ADR-NNNN: Title
## Context
## Decision
## Alternatives considered
## Consequences (good, bad, follow-ups)
```
