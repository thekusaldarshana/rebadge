# Core Concepts

`rebadge` replaces ad-hoc search-and-replace scripts with a small, explicit domain model. Every command (`scan`, `plan`, `review`, `decide`, `apply`, `verify`, `doctor`, `sync`) operates on these same concepts.

## 1. Name & BrandSpec

Instead of maintaining fragile regex lists, you declare a brand as a structured **Name** (an ordered sequence of words, plus optional aliases, acronyms, and style overrides).

For example, `"Acme Cloud"` → `"North Star"` automatically compiles every standard casing style:

| `StyleId` | `"Acme Cloud"` | `"North Star"` |
| --- | --- | --- |
| `display` | `Acme Cloud` | `North Star` |
| `display-lower` | `acme cloud` | `north star` |
| `display-upper` | `ACME CLOUD` | `NORTH STAR` |
| `pascal` | `AcmeCloud` | `NorthStar` |
| `camel` | `acmeCloud` | `northStar` |
| `kebab` | `acme-cloud` | `north-star` |
| `train` | `Acme-Cloud` | `North-Star` |
| `snake` | `acme_cloud` | `north_star` |
| `title-snake` | `Acme_Cloud` | `North_Star` |
| `screaming` | `ACME_CLOUD` | `NORTH_STAR` |
| `screaming-kebab` | `ACME-CLOUD` | `NORTH-STAR` |
| `dotted` | `acme.cloud` | `north.star` |
| `title-dotted` | `Acme.Cloud` | `North.Star` |
| `path` | `acme/cloud` | `north/star` |
| `title-path` | `Acme/Cloud` | `North/Star` |
| `joined-lower` | `acmecloud` | `northstar` |
| `joined-upper` | `ACMECLOUD` | `NORTHSTAR` |
| `scope` | `@acmecloud` | `@northstar` |

All exact variants (across primary name, aliases, extras, and custom `overrides`) are compiled into a single **Compressed-Alphabet Leftmost-Longest Aho-Corasick DFA** (`packages/core/src/matcher.ts`) with strict $O(n)$ worst-case time complexity. Word-boundary alignment ensures `"Beacon"` matches `"Beacon"` and `beacon-cli`, but **never** corrupts unrelated substrings like `radiobeacon`.

For non-canonical variants (e.g., `acme__Cloud`, `ACME:cloud`, `acme_Cloud`) or unaligned substrings (`myacmecloudapp`), `rebadge` runs a read-only **Possible Match Discovery** pass (`rebadge discover`). Candidates are reported with casing- and separator-preserving replacement suggestions so you can review and opt into them via `rebadge discover --accept [--apply]` or add custom matches anytime via `rebadge override add "<from>" "<to>"`.

## 2. Surfaces & FileKinds

An **Occurrence** is a single matched span in a file content or file path. Before deciding what to do with it, `rebadge` classifies:

- **`FileKind`** — broad file category (`source`, `manifest`, `config`, `docs`, `legal`, `changelog`, `lockfile`, `generated`, `binary`, `asset-svg`, `workflow`, `unknown`).
- **`SurfaceId`** — semantic surface of that occurrence (e.g. `identifier`, `string-literal`, `package-name`, `env-var`, `url-external`, `domain`, `email`, `legal`, `attribution`, `runtime-state-path`, `bundle-id`, `url-scheme`, `update-feed`, `storage-key`, `telemetry-key`, `oauth-client`, `ci-secret`, `lockfile`, `binary-name`, `svg-asset`, `generated`).

Ecosystem adapters (`node`, `electron`, `expo`, `docker`, `github-actions`) refine surfaces using format-preserving AST/structured parsers (`jsonc-parser`, `yaml`) without reformatting surrounding whitespace or comments.

## 3. Policy & Decisions

Every occurrence is assigned one of three deterministic actions:

- **`rewrite`** — safe to transform to the new brand.
- **`protect`** — must stay byte-identical (e.g., `LICENSE`, copyright attribution lines, `CHANGELOG.md`, upstream repo URLs, lockfiles).
- **`review`** — ambiguous or externally coupled (e.g., third-party dependency containing the brand word, external domain/URL, CI secret name). Must be resolved before `apply`.

Rules are evaluated by **specificity** (most specific selector wins), with explicit precedence tiers:

1. **Recorded decisions** (`.rebadge/decisions.jsonc`) — durable per-cluster or pattern-based decisions made by humans or agents via `rebadge decide`.
2. **Project config rules** (`rebadge.jsonc`) — custom `protect`, `rewrite`, `review` rules for your fork.
3. **Presets** (`oss-attribution`, `node-monorepo`, `electron`, `expo`, `python`, `cargo`, `docker`, `github-actions`).
4. **Built-in defaults** — safe fallback (protects legal/lockfiles/generated; routes ambiguous external references to `review`).

Use `rebadge explain <clusterId | occId | file[:line]>` at any time to see the exact winning rule and full evaluation trace.

## 4. Review Clusters

Instead of asking you to approve 200 identical occurrences one by one, `rebadge` groups `review` occurrences by semantic signature (surface + normalized text + context) into **Review Clusters** (`cl_<hash>`).

Each cluster carries:
- A suggested action and confidence score
- "Ours vs. theirs" cues explaining whether the reference belongs to your fork or upstream/third-party infrastructure
- Representative file snippets and occurrence counts

Recording one decision (`rebadge decide <clusterId> --as protect|rewrite --reason "..."`) resolves every occurrence in that cluster and persists durably across future runs and upstream syncs.

## 5. Plan Artifact & `planHash`

`rebadge plan` never mutates repository files. It produces a deterministic, content-addressed **Plan** containing:
- Exact byte-offset file edits and file/directory renames (ordered safely, including two-step temp renames for case-only changes on case-insensitive filesystems)
- Open review clusters
- Advisories and regenerate steps
- A SHA-256 `planHash` covering config, decisions, presets, and input file hashes

`rebadge apply` checks `planHash` and every target file's hash before writing. If anything changed since `plan`, it aborts cleanly with `E_PLAN_DRIFT` (exit code 5). When applied, it writes `.rebadge/ledger.json` so `rebadge undo` restores the working tree byte-identically.

## 6. Advisories & `needsHuman`

Some brand dependencies cannot be fixed by any codemod: runtime state directories (`~/.oldbrand`), OS bundle IDs, custom URL schemes, code-signing feeds, OAuth clients, CI secrets, and raster logos.

`rebadge doctor` emits structured **Advisories** (`info`, `warn`, or `action` severity). Five identity-class advisories carry `needsHuman: true` — signaling both CLI users and AI agents that an external human decision is required before launch. See [docs/advisories.md](advisories.md).

## 7. Upstream Sync

Forks rarely rebrand once and stop. `rebadge sync` keeps your fork tracking upstream cleanly:

1. Maintains an automated snapshot branch (`rebadge/upstream-snapshot`) that replays your exact `rebadge.jsonc` + `.rebadge/decisions.jsonc` onto upstream commits in a throwaway git worktree.
2. Merges the already-rebranded snapshot into your fork branch so git only sees genuine upstream feature changes — not thousands of noisy rename conflicts.
3. Runs **Radar** (`rebadge sync radar`) to flag brand-new external URLs, domains, packages, or advisories introduced by upstream commits before merging.
4. Stores cryptographic provenance trailers (`Rebadge-Upstream`, `Rebadge-Upstream-Ref`, `Rebadge-Config`, `Rebadge-Plan`) in git commits so sync state recovers even if `.rebadge/sync-state.json` is deleted.
