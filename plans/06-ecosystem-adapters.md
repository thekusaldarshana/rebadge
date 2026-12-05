---
title: Ecosystem adapters
status: draft
updated: 2026-12-05
---

# Ecosystem adapters

Back to [plan](plan.md). Lives in `packages/adapters`, driven by data in [presets](04-config-and-presets.md).

## Why adapters exist

Plain text substitution is right for most files and wrong for a few: structured manifests (rename a JSON *field*, not
text that happens to look like it), lockfiles (regenerate), native project files (Xcode, Gradle), and anything where the
brand has *meaning* to a platform (bundle IDs, schemes). Adapters hold that knowledge **as data first, code second**.

## Interface (typed, small)

```
Adapter = {
  id, detect(vfs) → Detection | null,                 // is this ecosystem present, with confidence + evidence
  roles(vfs)      → FileRole[],                       // path/glob → role (manifest, lockfile, native-project...)
  structuredEdits?(file, ctx) → Edit[],               // field-level edits via JSON/YAML/TOML-aware parsers
  surfaces?(occurrence, file) → SurfaceId | undefined // domain-specific classification hints
  checks?(vfs, plan) → Check[],                       // verification steps
  regenerate?(vfs) → RegenerateStep[],                // lockfiles etc. (declared, not run)
  advisories?: AdvisoryRef[]                          // ids from the advisory catalog
}
```

Rules: adapters never touch `fs` directly (they get the engine VFS), never execute target-repo code, never hold policy
literals that belong in presets. Structured edits preserve formatting and comments (concrete parser libraries decided
in P4 under the dependency policy in [12](12-engineering-standards.md)).

## v1 adapters (chosen from the real need: T3 Code family + Kusal's stack)

| Adapter | Detects | Does |
| --- | --- | --- |
| **node** | `package.json`, workspaces, pnpm/npm/yarn | Field-aware edits (`name`, `bin`, `repository`, `homepage`, `bugs`, `publishConfig`); workspace scope consistency (`@old/*` → `@new/*` incl. `workspace:*` deps, tsconfig paths, import specifiers); lockfile → `regenerate` with the detected package manager command; `.npmrc`, `pnpm-workspace.yaml` roles |
| **electron** | `electron-builder` config, `electron` dep | `appId`, `productName`, `artifactName`, `protocols`/URL schemes, `publish` feed, update config; advisories for identity and updater |
| **expo / react-native** | `app.json`/`app.config.*`, `expo` dep, `ios/` `android/` | `name`, `slug`, `scheme`, `ios.bundleIdentifier`, `android.package`, EAS project IDs flagged (external); native dirs: `Info.plist`, `AndroidManifest.xml`, `build.gradle`, Xcode project names (careful, rename + content) |
| **docker** | `Dockerfile`, compose files | image names, service names, entrypoint script names, labels; registry paths flagged external |
| **github-actions** | `.github/workflows` | workflow/job names; **secret and variable names → review** (they live in someone else's settings); upstream repo references protected |

## Next adapters (post-v1, community-friendly)

`python` (pyproject name, package dir rename + import paths), `cargo` (crate name, lockfile regenerate), `go` (module
path, import paths), `gradle/android` standalone, `xcode` standalone, `helm`, `terraform`. Each is mostly a preset +
fixtures; the interface stays the same.

## Detection and presets

`init` runs `detect()` for all adapters, shows what it found with evidence ("package.json with pnpm workspaces; electron-builder
config in apps/desktop"), and proposes presets. The user can edit the list in config.

## Lockfiles (explicit policy)

Never text-edited: a rewritten integrity hash or resolution path produces subtly broken installs. The plan lists
`regenerate` steps with the exact command, and `apply --regenerate` can run them (opt-in, uses the injected `Process`
port, shows output). Verify then re-checks consistency (e.g. no old workspace names in the lockfile's importers).

## Structured vs text edits: the rule

1. If an adapter owns the file role *and* the match is inside a recognised structured field, use the structured edit.
2. Otherwise fall back to the generic matcher/policy path.
3. Both produce the same `Edit` type, so plans, undo and verification do not care.

## Fixture strategy

Every adapter ships fixtures: a minimal real-shaped project per ecosystem (pinned, license-clean), asserted through the
[conformance suite](11-testing-and-conformance.md) plus adapter-specific golden outputs.
