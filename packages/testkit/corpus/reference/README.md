# Reference inputs (optional local parity evaluation)

> **Important:** `rebadge` is a universal open-source tool. Production packages (`@rebadge/core`, `@rebadge/presets`, `@rebadge/engine`, `@rebadge/adapters`, `@rebadge/cli`, `@rebadge/mcp`) must **never** hardcode rules, names, or paths from these reference inputs. They exist strictly as an optional local differential-parity benchmark outside the core OSS corpus.

## Pinned reference metadata (recorded 2026-12-05)

| Input | Type | Pinned hash / commit | Notes |
| --- | --- | --- | --- |
| Upstream snapshot (large tree, stored by reference) | git commit | `fa9b8a255bf9d89ea60b233675e7cb740b1de8f1` | Re-materialize into a scratch copy via `git clone --no-hardlinks` or `git archive`; never run against the live directory. |
| Reference script (`rebrand.mjs`) | SHA-256 | `e2dd0a8fc2e0d5dcaaa20fcaa33285d779365f1bc3a911763db3d7428e422bf8` | Hand-written 212-line script used as differential parity baseline. |
| Reference notes (`rebrand.md`) | SHA-256 | `5745fedf23a5c06b35db108604fd3ee9812864c5b48d4f5121c5315f80257ff0` | Documents manual steps and intentionally kept namespaces. |

## Verification

Provide environment variable `REBADGE_REFERENCE_ROOT` (pointing to a scratch copy, never a live working tree) when running local parity benchmarks. Open-source CI runs against synthetic and permissive-licensed public corpus fixtures in `packages/testkit/corpus/manifest.jsonc`.
