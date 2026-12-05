# Advisory Reference (`rebadge doctor`)

Advisories flag operational, platform, legal, and visual brand dependencies that no codemod can safely finish on its own.

Advisories marked **`needsHuman: true`** represent external identity or credential decisions (app store bundle IDs, OAuth providers, code-signing keys, package registry names). AI agents **must** surface these to the human owner rather than inventing values.

Run `rebadge doctor` at any time (even before `rebadge init`) to inspect active advisories, and acknowledge reviewed items with:

```bash
rebadge doctor ack <advisory-id> --reason "<how this was handled>"
```

---

### `runtime-state-path`
- **Severity:** `action` · **Needs human:** No (migration code recommended)
- **Why it matters:** Detected user home, XDG, or app-data paths (`~/.oldbrand`, `Application Support/OldBrand`). Existing users' local databases, settings, or sessions will be orphaned unless migrated.
- **Remediation:** Add a one-time startup migration helper that checks the legacy directory and copies or links state to the new path when the new directory does not yet exist.

### `env-var-prefix`
- **Severity:** `warn` · **Needs human:** No
- **Why it matters:** Scripts, CI workflows, and user shell profiles exporting `OLD_BRAND_*` environment variables will silently stop taking effect.
- **Remediation:** Support the new variable with a fallback to the legacy variable (e.g. `process.env.NEW_BRAND_HOME ?? process.env.OLD_BRAND_HOME`) and log a deprecation warning for one release cycle.

### `bundle-identity`
- **Severity:** `action` · **Needs human:** **Yes**
- **Why it matters:** Changing Electron `appId`, iOS `bundleIdentifier`, or Android `applicationId`/`package` creates a brand-new app to the OS and app stores: existing installs will not upgrade in place and OS keychain entries reset.
- **Remediation:** Confirm with release owners whether to ship a fresh app identity; update Apple provisioning profiles, notarization credentials, and Google Play signing keys for the new ID.

### `url-scheme`
- **Severity:** `action` · **Needs human:** **Yes**
- **Why it matters:** Existing deep links, bookmarks, and OAuth callback URIs referencing `oldbrand://` will break.
- **Remediation:** Register the new custom protocol/deep-link scheme in desktop/mobile manifests and update OAuth redirect URIs at identity providers.

### `update-feed-and-signing`
- **Severity:** `action` · **Needs human:** **Yes**
- **Why it matters:** Auto-updaters will fail signature verification or pull releases from the upstream project's update channel until pointed to your own release infrastructure and signing keys.
- **Remediation:** Generate fresh code-signing keys, update publisher/feed URLs, and rotate embedded public keys.

### `storage-keys`
- **Severity:** `warn` · **Needs human:** No
- **Why it matters:** Persisted `localStorage`, `IndexedDB`, `AsyncStorage`, or database names containing the old brand will reset saved preferences on upgrade.
- **Remediation:** Add a one-time startup migration reading legacy storage keys and copying them to the new keys.

### `external-identifiers-kept`
- **Severity:** `warn` · **Needs human:** No
- **Why it matters:** Protected or unreviewed external URLs, domains, or emails still point to upstream issue trackers, docs, or API endpoints.
- **Remediation:** Run `rebadge review list` and confirm every kept external reference is intentional (replace endpoints you own, keep upstream attribution/links you don't).

### `telemetry-keys`
- **Severity:** `action` · **Needs human:** No
- **Why it matters:** Hardcoded analytics or crash-reporting DSNs/keys near brand references could send your fork's telemetry to the upstream project's account.
- **Remediation:** Remove, disable by default, or replace telemetry keys/DSNs with your own credentials.

### `oauth-clients`
- **Severity:** `action` · **Needs human:** **Yes**
- **Why it matters:** Identity providers reject mismatched redirect URIs and display the original app's name on consent screens.
- **Remediation:** Register new OAuth apps under your organization and update client IDs and redirect URIs.

### `ci-secrets-and-vars`
- **Severity:** `action` · **Needs human:** No
- **Why it matters:** GitHub Actions `${{ secrets.* }}` and `${{ vars.* }}` names live in external repository settings; renaming them in workflow YAML alone breaks CI.
- **Remediation:** Create matching secrets/variables in your CI repository settings before renaming them in workflow files, or protect the existing secret names.

### `lockfile-regeneration`
- **Severity:** `warn` · **Needs human:** No
- **Why it matters:** `rebadge` never text-edits lockfiles (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`) because editing hashes corrupts package integrity.
- **Remediation:** Run `rebadge apply --regenerate` or invoke your package manager's lockfile install command (`pnpm install`, `npm install`, `cargo generate-lockfile`).

### `binary-brand-assets`
- **Severity:** `warn` · **Needs human:** No
- **Why it matters:** Renaming `.png`/`.ico`/`.icns` files does not redraw pixels, and rewritten text inside `.svg` wordmarks requires visual inspection for layout and kerning.
- **Remediation:** Replace raster icons/splash screens and visually inspect rewritten SVGs listed in the advisory evidence.

### `generated-files`
- **Severity:** `info` · **Needs human:** No
- **Why it matters:** Generated, compiled, or minified artifacts (`dist/`, `*.min.js`, `*.map`) are skipped during text rewriting.
- **Remediation:** Re-run your project's build command after `rebadge apply` to regenerate fresh outputs.

### `registry-name`
- **Severity:** `info` · **Needs human:** **Yes**
- **Why it matters:** Renamed package names in `package.json`, `pyproject.toml`, or `Cargo.toml` may already be taken on npm, PyPI, or crates.io.
- **Remediation:** Verify package and scope availability on your target registry prior to publishing.

### `license-and-attribution`
- **Severity:** `info` · **Needs human:** No
- **Why it matters:** Permissive open-source licenses (MIT, Apache-2.0, BSD) legally require keeping original copyright and license notices intact.
- **Remediation:** Leave the preserved upstream `LICENSE` and copyright lines untouched alongside your own copyright notice.

### `trademark-note`
- **Severity:** `info` · **Needs human:** No
- **Why it matters:** Automated rebranding updates source code and filenames, not legal trademark clearance. This notice is informational and not legal advice.
- **Remediation:** Verify trademark and domain availability for your chosen new brand before public launch.

### `stale-decisions`
- **Severity:** `warn` · **Needs human:** No
- **Why it matters:** Recorded entries in `.rebadge/decisions.jsonc` that no longer match any occurrence add clutter and could unexpectedly match future code.
- **Remediation:** Review and prune unmatched entries from `.rebadge/decisions.jsonc`.
