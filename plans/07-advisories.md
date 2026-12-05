---
title: Advisories and doctor
status: draft
updated: 2026-12-05
---

# Advisories and `doctor`

Back to [plan](plan.md). Answers the question "can the tool warn about what it cannot fix?": **yes, as a first-class
output**, not a footnote.

## Principle

A rebrand has consequences a codemod cannot resolve: user data in `~/.oldname`, installed apps that will not update,
signing keys pinned to the old identity, logos whose pixels show the old name. The tool must (1) *detect* these from
evidence in the tree, (2) *explain* the consequence, (3) give *remediation steps*, and (4) be machine-readable so agents
can act on them.

## Advisory object

```
Advisory = {
  id:          "runtime-state-path",
  severity:    "info" | "warn" | "action",        // action = do something before shipping
  title, summary,
  why:         "...consequence if ignored",
  evidence:    [ { file, line, snippet, occurrenceIds } ],
  remediation: [ { step, command?, snippet?, docs? } ],
  autofix?:    "none" | "snippet" | "plan-edit",   // v1: mostly snippet; never silent data moves
  status:      "open" | "acknowledged"             // acknowledgements persist in decisions file
}
```

## Catalog (data, `packages/presets/advisories/*.jsonc`)

Detection rules reference **surfaces, adapter signals and patterns**, so the catalog is data and grows without engine
changes. Initial set:

| Advisory id | Detected from | Consequence | Remediation sketch |
| --- | --- | --- | --- |
| `runtime-state-path` | surface `runtime-state-path`: home-dir joins with brand segment (`~/.name`, `os.homedir()` + `.name`, XDG, `app.getPath`, `%APPDATA%`) | Existing users' chats/db/settings are orphaned | Add a one-time migration (copy or symlink old → new dir), keep reading old path for N releases; snippet generator per language |
| `env-var-prefix` | surface `env-var` with brand prefix | Users' existing env/config silently stop working | Dual-read with deprecation warning for one major version |
| `bundle-identity` | electron `appId`, iOS bundle ID, Android package | Store identity changes; installs will not upgrade; keychain/credentials reset | Decide fresh-app vs keep ID; update provisioning/notarisation |
| `url-scheme` | `protocols`, `scheme`, deep links | Existing deep links and OAuth redirects break | Register new scheme; update OAuth redirect URIs at providers |
| `update-feed-and-signing` | updater config, public key files, manifest names | Auto-update from old channel breaks; signature verification fails | New keypair, new feed, one-time migration release |
| `storage-keys` | localStorage/IndexedDB/DB/table names with brand | Client state lost | Key migration on first run |
| `external-identifiers-kept` | clusters decided `protect`/`review` with domains, endpoints, keys, Slack IDs | You still point at the upstream's property | Replace or disable deliberately; list with owners |
| `telemetry-keys` | analytics SDK keys (PostHog, Sentry DSN, etc.) | Your fork may send data to the upstream's project | Remove or replace; default off |
| `oauth-clients` | client IDs, redirect URIs | Providers reject unknown redirects | Register your own clients |
| `ci-secrets-and-vars` | workflow `secrets.X`, `vars.X` | Names live in external settings, not in the repo | Rename in settings or keep names |
| `lockfile-regeneration` | lockfile role | Install will be inconsistent until regenerated | Exact command per package manager |
| `binary-brand-assets` | binary files with brand in the *name*; SVG text matches | Pixels still show the old wordmark | List files; redraw |
| `generated-files` | generated/minified/source maps | Not edited; will be rebuilt | Rebuild |
| `registry-name` | `package.json` name/publishConfig; crate/pypi name | Publishing under the new name may collide or confuse | Check availability (offline hint; network check opt-in) |
| `license-and-attribution` | protected `legal`/`attribution` spans | Informational: shows what was preserved and why | Keep credit; MIT requires notice |
| `trademark-note` | always (info) | Name and logo may be someone's trademark | Not legal advice; check before shipping |
| `stale-decisions` | decisions with no matching occurrences | File rotting | Prune |

## `doctor` command

`doctor` works on **any tree, before or after** a rebrand and with no config:

- before: "this repo has these surfaces tied to the brand" (a *brand surface map*): counts per surface, adapters
  detected, protected spans, advisories that will apply. Great for deciding whether a rebrand is cheap or painful.
- after: confirms advisories are acknowledged/handled, leftovers are intentional, decisions are not stale.
- `--json` output follows the same contract as other commands ([10](10-agent-surface.md)); exit code non-zero when an
  `action`-severity advisory is open (CI-friendly).

## Acknowledgement and persistence

Advisories are never auto-dismissed. `doctor ack <id> --reason "..."` records it in the decisions file with
provenance; the report shows acknowledged items collapsed. This makes the final checklist auditable.

## Optional helpers (later, explicit opt-in)

- Snippet generators for runtime-state migration (TS/Node, Rust, Python) given detected path forms. Output is a patch
  proposal in the plan, never applied silently.
- Registry availability checks (network; off by default; behind an explicit flag and a port so it can be faked).
