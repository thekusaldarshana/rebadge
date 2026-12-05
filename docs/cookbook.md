# Cookbook

Practical recipes for rebranding seven common ecosystems and keeping forks synced with upstream.

---

## 1. pnpm Monorepo (`@acme-cloud/*` → `@north-star/*`)

```bash
rebadge init --from "Acme Cloud" --to "North Star" --preset oss-attribution --preset node-monorepo
rebadge plan --format md
rebadge review list
rebadge apply --regenerate
rebadge verify
```

**What happens automatically:**
- Rewrites `@acme-cloud/*` workspace package names, `workspace:*` dependencies, and `bin` entries across all workspace `package.json` files.
- Keeps `author` attribution and `LICENSE` byte-identical.
- Routes third-party dependencies containing `"acme-cloud"` to `review` instead of guessing.
- Skips `pnpm-lock.yaml` during text editing and regenerates it cleanly via `--regenerate`.

---

## 2. Next.js Web Application

```bash
rebadge init --from "Acme Cloud" --to "North Star" --preset oss-attribution --preset node-monorepo
rebadge doctor
rebadge plan
rebadge review list
rebadge apply
rebadge verify
```

**Watch out for:**
- `NEXT_PUBLIC_ACME_CLOUD_*` environment variables trigger `env-var-prefix` so you remember to update `.env` and hosting dashboards.
- `public/wordmark.svg` text is rewritten, while `public/acme-cloud-favicon.png` is renamed and flagged under `binary-brand-assets` so you replace the pixels.

---

## 3. Vite + React SPA

```bash
rebadge init --from "Orbit Studio" --to "Lumen Deck" --preset oss-attribution --preset node-monorepo
rebadge plan
rebadge apply
rebadge verify
```

**Watch out for:**
- `localStorage` / `IndexedDB` keys (e.g. `"orbit_studio_prefs"`) emit the `storage-keys` advisory so you can optionally migrate returning users' saved preferences on startup.

---

## 4. Electron Desktop App

```bash
rebadge init --from "Acme Cloud" --to "North Star" --preset oss-attribution --preset node-monorepo --preset electron
rebadge doctor
rebadge plan
rebadge review list
rebadge apply
rebadge verify
```

**Watch out for:**
- The `electron` adapter inspects `electron-builder.json` (`appId`, `productName`, `artifactName`, `protocols.schemes`, `publish`) using format-preserving JSONC edits.
- Three **`needsHuman: true`** advisories surface immediately: `bundle-identity`, `url-scheme`, and `update-feed-and-signing`. Confirm your new `appId`, custom protocol scheme, and code-signing keys before shipping.
- Home-directory state paths (`~/.acme-cloud`) emit `runtime-state-path` with a startup migration snippet.

---

## 5. Expo / React Native Mobile App

```bash
rebadge init --from "Acme Cloud" --to "North Star" --preset oss-attribution --preset node-monorepo --preset expo
rebadge doctor
rebadge plan
rebadge review list
rebadge apply
rebadge verify
```

**Watch out for:**
- `app.json` (`expo.name`, `expo.slug`, `expo.scheme`) is updated while `extra.eas.projectId` and `eas.json` project identifiers are protected or surfaced under `update-feed-and-signing` (`needsHuman: true`).
- Native manifests (`ios/*/Info.plist`, `android/app/build.gradle`) surface `bundle-identity` and `url-scheme` advisories for store provisioning review.

---

## 6. Python CLI (`quarry-tool` → `cairn-tool`)

```bash
rebadge init --from "Quarry Tool" --to "Cairn Tool" --preset oss-attribution --preset python
rebadge plan
rebadge apply
rebadge verify
```

**What happens automatically:**
- Updates `pyproject.toml` (`name`, CLI entrypoints), renames `src/quarry_tool/` → `src/cairn_tool/` and `tests/test_quarry_tool.py` → `tests/test_cairn_tool.py`, and rewrites `from quarry_tool import ...` imports.
- Preserves `LICENSE` and skips `poetry.lock` / `uv.lock`.

---

## 7. Rust Cargo Crate (`anvil-core` → `forge-core`)

```bash
rebadge init --from "Anvil Core" --to "Forge Core" --preset oss-attribution --preset cargo
rebadge plan
rebadge apply
cargo generate-lockfile
rebadge verify
```

**What happens automatically:**
- Updates `Cargo.toml` crate names (`anvil-core` → `forge-core`) and Rust snake_case symbols (`anvil_core_*` → `forge_core_*`).
- Leaves `Cargo.lock` untouched so Cargo regenerates checksums cleanly.

---

## 8. Keeping a Fork in Sync with Upstream (`rebadge sync`)

After your initial rebrand is committed on your fork branch:

```bash
# 1. Anchor the upstream baseline once (creates rebadge/upstream-snapshot + merge-base)
rebadge sync init --ref upstream/main

# 2. Later, after `git fetch upstream`, check status and run Radar first
rebadge sync status --ref upstream/main
rebadge sync radar --ref upstream/main

# 3. Replay your rebadge config/decisions onto upstream and merge cleanly
rebadge sync run --ref upstream/main

# If merge conflicts occur on files you also modified in your fork:
# resolve conflicts manually and commit, OR abort cleanly:
rebadge sync abort
```

### Advanced: Snapshot-only mode & Multi-hop Forks

- **Snapshot-only (`--snapshot-only`):** Updates `rebadge/upstream-snapshot` without merging into your current branch so you can inspect `git diff HEAD..rebadge/upstream-snapshot` or open a PR.
- **Recovery without `.rebadge/sync-state.json`:** `rebadge sync` writes cryptographic trailers (`Rebadge-Upstream`, `Rebadge-Upstream-Ref`, `Rebadge-Config`, `Rebadge-Plan`) into snapshot and merge commits. Even if `.rebadge/sync-state.json` is deleted or gitignored, `sync status` and `sync run` recover state automatically from git history.
- **Multi-hop partially rebranded forks:** If your upstream is itself a fork that retains some original brand references, add explicit `protect` rules in `rebadge.jsonc` for upstream-specific identifiers you want untouched, and review new items via `rebadge sync radar` before each merge.
