# Judging Review Clusters (Ours vs Theirs)

`rebadge` routes ambiguous or external-reference occurrences into a clustered `review` queue so neither humans nor agents accidentally break links, packages, or legal attribution.

## Decision Heuristic Table

| Surface / Pattern | Ownership Cue | Default Decision | Why |
| --- | --- | --- | --- |
| Upstream GitHub URL (`https://github.com/<upstream>/<repo>`) | `likely-external` | `protect` | Rewriting creates dead 404 links unless you already own the target URL. |
| Third-party npm/PyPI/crate dependency | `likely-external` | `protect` | Renaming an external dependency breaks package installation. |
| License / Copyright / `THIRD_PARTY_NOTICES` | `likely-external` | `protect` | Preserves mandatory open-source attribution. |
| Internal workspace package (`@old-org/pkg` inside `packages/*`) | `likely-internal` | `rewrite` | Part of the forked monorepo; keeping old scope breaks internal consistency. |
| Telemetry DSN / OAuth Client ID / CI `secrets.*` | `likely-external` | `protect` + **ask human** | External provider keys cannot be renamed purely in source code. |
| Custom runtime state path (`~/.old-brand`) | `likely-internal` | `rewrite` + surface `runtime-state-path` advisory | Prevents fork state colliding with upstream installs; requires migration notice. |
| External Docker base image (`FROM ghcr.io/<upstream>/base`) | `likely-external` | `protect` | Pulling a non-existent renamed image breaks container builds. |
| Fork-owned docs / homepage URL (when human explicitly provides new domain) | `ambiguous` | `rewrite` only if confirmed by human | Ask the human for their target domain before rewriting URLs. |

## Writing Good Reasons

Always record a concise, verifiable reason with `--reason` / `reason`:
- Good: `"Upstream GitHub repository URL; fork has not published docs at a new domain yet."`
- Good: `"External npm dependency published by upstream; must remain installable."`
- Bad: `"protecting to be safe"` (obscures intent and causes decision rot).

## Using Pattern Templates

When dozens of occurrences share one prefix (e.g., `https://github.com/acme-cloud/**`), preview first with `--dry-run` / `dryRun: true`:

```bash
rebadge decide --pattern "https://github.com/acme-cloud/**" --as protect --reason "Upstream repo links" --dry-run
```
