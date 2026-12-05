# Ecosystem Adapter Notes

`rebadge` ships with five built-in data-driven ecosystem adapters active by default.

## 1. Node / TypeScript Monorepos (`node`, preset `node-monorepo`)
- Recognizes `package.json`, `pnpm-workspace.yaml`, `turbo.json`, and lockfiles (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`).
- Auto-rewrites internal workspace package names and matching cross-package dependency references.
- Routes external npm dependencies containing the old brand name to `review` so upstream packages aren't broken.
- Protects `author` / `contributors` fields when `oss-attribution` is active.
- Never edits lockfiles directly; emits `lockfile-regeneration` advisory with the exact package-manager command.

## 2. Electron Desktop (`electron`, preset `electron`)
- Inspects `electron-builder.{json,json5,yml,yaml}` and `package.json#build`.
- Maps `appId` -> `bundle-id`, `protocols.schemes` -> `url-scheme`, `publish` -> `update-feed`.
- Automatically triggers `needsHuman: true` advisories for `bundle-identity`, `url-scheme`, and `update-feed-and-signing`.

## 3. Expo / React Native (`expo`, preset `expo`)
- Inspects `app.json`, `app.config.*`, `eas.json`, plus iOS `Info.plist` and Android `AndroidManifest.xml`.
- Maps `expo.ios.bundleIdentifier` and `expo.android.package` -> `bundle-id`, `expo.scheme` -> `url-scheme`.
- Protects EAS `extra.eas.projectId` (external Expo cloud project identifier) from accidental mutation.

## 4. Docker & Compose (`docker`, preset `docker`)
- Inspects `Dockerfile*` and `docker-compose*.{yml,yaml}` / `compose*.{yml,yaml}`.
- Routes external base images (`FROM ghcr.io/...`, `image: registry/...`) to `review` while allowing internal service/container names to be rewritten cleanly.

## 5. GitHub Actions (`github-actions`, preset `github-actions`)
- Inspects `.github/workflows/*.{yml,yaml}` and `.github/actions/**`.
- Routes `${{ secrets.* }}` and `${{ vars.* }}` expressions strictly to `review` and emits `ci-secrets-and-vars` so CI pipelines don't silently break when external repository secrets haven't been renamed yet.
