# Advisory Playbooks & Human Handoff

Advisories flag operational, legal, and runtime consequences that **no codemod can safely finish on its own**.

## Mandatory Human-Decision Advisories (`needsHuman: true`)

Always stop and present these explicitly to the user with their evidence files and consequences:

1. **`bundle-identity`** (`action`, `needsHuman: true`)
   - Electron `appId`, iOS `bundleIdentifier`, Android `applicationId`/`package`.
   - Changing it creates a brand-new app identity to OS app stores and resets OS keychains.
   - Ask the human: *"Should this fork ship under a brand-new bundle ID, and do you have provisioning profiles/signing keys ready?"*

2. **`url-scheme`** (`action`, `needsHuman: true`)
   - Custom deep-link protocols (e.g., `oldbrand://`).
   - Breaks existing deep links and OAuth callback URIs until updated at identity providers.

3. **`update-feed-and-signing`** (`action`, `needsHuman: true`)
   - Auto-updater feeds (`electron-builder` `publish`, Squirrel, Sparkle) and code-signing identities.
   - Must point to the fork's own release channel and fresh signing keypair so updates neither fail signature verification nor pull upstream binaries.

4. **`oauth-clients`** (`action`, `needsHuman: true`)
   - OAuth client IDs and redirect URIs.
   - Require registering new OAuth applications under the fork's organization.

5. **`registry-name`** (`info`, `needsHuman: true`)
   - Manifest package names changed; verify name/scope availability on npm, PyPI, or crates.io before publishing.

## Operational Advisories (`needsHuman: false`)

Report these in your final summary so the user can follow up:
- **`runtime-state-path`** (`action`): Offer the startup migration snippet so existing users don't lose local config/databases.
- **`telemetry-keys`** (`action`): Ensure telemetry/Sentry/PostHog keys are disabled or swapped so crash data doesn't leak to upstream.
- **`ci-secrets-and-vars`** (`action`): Remind the user to provision matching CI secrets/vars before renaming workflow expressions.
- **`env-var-prefix`** (`warn`): Suggest reading `NEW_VAR ?? OLD_VAR` for one release cycle.
- **`storage-keys`** (`warn`): Flag `localStorage`/IndexedDB/AsyncStorage keys that may need first-launch migration.
- **`lockfile-regeneration`** (`warn`): Run the package manager's lockfile regeneration command; never edit lockfiles by hand.
- **`binary-brand-assets`** (`warn`): List PNG/ICO/ICNS/SVG artwork paths that still visually depict the old logo.
- **`external-identifiers-kept`** (`warn`): Summarize protected upstream URLs/domains/emails that remain in the repository.
- **`license-and-attribution`** (`info`): Confirm original licenses and copyright lines were kept byte-identical.
- **`trademark-note`** (`info`): Include the non-legal-advice reminder to verify trademark clearance before public launch.
