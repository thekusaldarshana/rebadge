/**
 * Data-driven Advisory Catalog (P4.07, P4.08, P4.10, plans/07-advisories.md).
 * Every advisory is declared as structured data with detection rules over surfaces,
 * adapter signals, or conditions, plus human-readable consequences and remediation steps.
 */
import type { SurfaceId } from "@rebadge/core";

export interface AdvisoryCatalogEntry {
  readonly id: string;
  readonly severity: "info" | "warn" | "action";
  readonly needsHuman: boolean;
  readonly title: string;
  readonly summary: string;
  readonly why: string;
  readonly triggerSurfaces?: readonly SurfaceId[];
  readonly triggerAlways?: boolean;
  readonly triggerOnStaleDecisions?: boolean;
  readonly triggerOnRegenerate?: boolean;
  readonly triggerOnPublishManifest?: boolean;
  readonly autofix: "none" | "snippet" | "plan-edit";
  readonly remediation: readonly {
    readonly step: string;
    readonly command?: string;
    readonly snippet?: string;
    readonly docs?: string;
  }[];
}

export const ADVISORY_CATALOG: readonly AdvisoryCatalogEntry[] = [
  {
    id: "runtime-state-path",
    severity: "action",
    needsHuman: false,
    title: "Runtime state directory paths changed",
    summary: "Detected user home, XDG, or app-data directory paths tied to the brand name.",
    why: "Existing users' local databases, credentials, chats, or settings stored under the old directory will be orphaned unless migrated.",
    triggerSurfaces: ["runtime-state-path"],
    autofix: "snippet",
    remediation: [
      {
        step: "Add a one-time startup migration helper that checks the legacy directory and copies or links state to the new path.",
        snippet: [
          "// Proposal only — review before adding to startup:",
          'import fs from "node:fs";',
          'import os from "node:os";',
          'import path from "node:path";',
          "export function migrateLegacyStateDir(oldName: string, newName: string): void {",
          "  const oldDir = path.join(os.homedir(), `.${oldName}`);",
          "  const newDir = path.join(os.homedir(), `.${newName}`);",
          "  if (fs.existsSync(oldDir) && !fs.existsSync(newDir)) {",
          "    fs.cpSync(oldDir, newDir, { recursive: true });",
          "  }",
          "}",
        ].join("\n"),
        docs: "docs/advisories.md#runtime-state-path",
      },
    ],
  },
  {
    id: "env-var-prefix",
    severity: "warn",
    needsHuman: false,
    title: "Environment variable prefix changed",
    summary: "Detected environment variables prefixed with the brand name.",
    why: "Existing scripts, CI pipelines, and user shell profiles exporting the old variable names will silently stop taking effect.",
    triggerSurfaces: ["env-var"],
    autofix: "snippet",
    remediation: [
      {
        step: "Read the new env var with a fallback to the legacy name and emit a deprecation warning for one major release.",
        snippet: "const value = process.env.NEW_BRAND_HOME ?? process.env.OLD_BRAND_HOME;",
        docs: "docs/advisories.md#env-var-prefix",
      },
    ],
  },
  {
    id: "bundle-identity",
    severity: "action",
    needsHuman: true,
    title: "Platform bundle or application identity changed",
    summary: "Detected Electron appId, iOS bundleIdentifier, or Android applicationId/package.",
    why: "Changing bundle identity creates a brand-new app to the OS/store: existing installs will not upgrade in place and OS keychain entries reset.",
    triggerSurfaces: ["bundle-id"],
    autofix: "none",
    remediation: [
      {
        step: "Confirm with product/release owners whether to ship as a fresh app identity or preserve the existing bundle ID.",
        docs: "docs/advisories.md#bundle-identity",
      },
      {
        step: "Update Apple provisioning profiles, notarization credentials, and Google Play signing keys for the new bundle ID.",
      },
    ],
  },
  {
    id: "url-scheme",
    severity: "action",
    needsHuman: true,
    title: "Custom URL protocol or deep-link scheme changed",
    summary: "Detected custom protocol handlers or deep-link schemes tied to the brand.",
    why: "Existing deep links, bookmarks, and OAuth callback URIs using the old scheme will break.",
    triggerSurfaces: ["url-scheme"],
    autofix: "none",
    remediation: [
      {
        step: "Register the new URL scheme across desktop/mobile manifests and update OAuth redirect URIs at identity providers.",
        docs: "docs/advisories.md#url-scheme",
      },
    ],
  },
  {
    id: "update-feed-and-signing",
    severity: "action",
    needsHuman: true,
    title: "Auto-updater feed or code-signing identity requires manual setup",
    summary: "Detected update feed configuration or signing metadata.",
    why: "Auto-updates will fail signature verification or pull releases from the upstream channel until re-signed with your own keys and feed URL.",
    triggerSurfaces: ["update-feed"],
    autofix: "none",
    remediation: [
      {
        step: "Generate a fresh signing keypair, point the updater feed to your release channel, and rotate public keys.",
        docs: "docs/advisories.md#update-feed-and-signing",
      },
    ],
  },
  {
    id: "storage-keys",
    severity: "warn",
    needsHuman: false,
    title: "Client or database storage keys changed",
    summary:
      "Detected localStorage, IndexedDB, AsyncStorage, or database names containing the brand.",
    why: "Users upgrading in place may lose persisted preferences or cached state unless migrated on first launch.",
    triggerSurfaces: ["storage-key"],
    autofix: "snippet",
    remediation: [
      {
        step: "Add a one-time key migration on startup from legacy storage keys to new keys.",
        docs: "docs/advisories.md#storage-keys",
      },
    ],
  },
  {
    id: "external-identifiers-kept",
    severity: "warn",
    needsHuman: false,
    title: "External URLs, domains, or emails still reference upstream",
    summary:
      "Protected or unreviewed external references (URLs, domains, emails) remain in the tree.",
    why: "Your fork may still link to upstream issue trackers, docs, endpoints, or mailboxes. Verify each kept reference is intentional.",
    triggerSurfaces: ["url-external", "domain", "email"],
    autofix: "none",
    remediation: [
      {
        step: "Review kept external references with `rebadge review list` and replace endpoints you own.",
        command: "rebadge review list",
        docs: "docs/advisories.md#external-identifiers-kept",
      },
    ],
  },
  {
    id: "telemetry-keys",
    severity: "action",
    needsHuman: false,
    title: "Analytics or telemetry SDK keys detected",
    summary: "Detected analytics/error-reporting project keys or DSNs near brand references.",
    why: "Your rebranded fork may transmit telemetry or crash reports to the upstream project's account.",
    triggerSurfaces: ["telemetry-key"],
    autofix: "none",
    remediation: [
      {
        step: "Remove, disable by default, or replace telemetry keys/DSNs with your own project credentials.",
        docs: "docs/advisories.md#telemetry-keys",
      },
    ],
  },
  {
    id: "oauth-clients",
    severity: "action",
    needsHuman: true,
    title: "OAuth client IDs or redirect URIs detected",
    summary: "Detected OAuth client configuration tied to the brand.",
    why: "Identity providers reject mismatched redirect URIs and attribute consent screens to the original app.",
    triggerSurfaces: ["oauth-client"],
    autofix: "none",
    remediation: [
      {
        step: "Register new OAuth applications under your organization and update client IDs and redirect URIs.",
        docs: "docs/advisories.md#oauth-clients",
      },
    ],
  },
  {
    id: "ci-secrets-and-vars",
    severity: "action",
    needsHuman: false,
    title: "CI workflow secrets or variables detected",
    summary: "Detected CI workflow references to `secrets.*` or `vars.*`.",
    why: "Secret and variable names live in external CI provider settings, not in git; renaming them in YAML alone breaks CI.",
    triggerSurfaces: ["ci-secret"],
    autofix: "none",
    remediation: [
      {
        step: "Create matching secrets/variables in your CI repository settings before renaming them in workflows, or keep existing names.",
        docs: "docs/advisories.md#ci-secrets-and-vars",
      },
    ],
  },
  {
    id: "lockfile-regeneration",
    severity: "warn",
    needsHuman: false,
    title: "Lockfiles must be regenerated by the package manager",
    summary: "Lockfiles were intentionally not text-edited to preserve dependency integrity.",
    why: "Text-editing lockfiles corrupts integrity hashes and workspace importer graphs.",
    triggerSurfaces: ["lockfile"],
    triggerOnRegenerate: true,
    autofix: "none",
    remediation: [
      {
        step: "Re-run `rebadge apply --regenerate` or execute the listed package-manager lockfile command.",
        command: "rebadge apply --regenerate",
        docs: "docs/advisories.md#lockfile-regeneration",
      },
    ],
  },
  {
    id: "binary-brand-assets",
    severity: "warn",
    needsHuman: false,
    title: "Binary assets or SVG artwork may still depict the old visual brand",
    summary:
      "Detected binary files with brand names in their filename or SVG files with brand text.",
    why: "Renaming a PNG/ICO/ICNS file does not redraw pixels, and SVG text rewrites need visual inspection for layout/kerning.",
    triggerSurfaces: ["binary-name", "svg-asset"],
    autofix: "none",
    remediation: [
      {
        step: "Inspect and replace icons, splash screens, wordmarks, and SVG artwork listed in evidence.",
        docs: "docs/advisories.md#binary-brand-assets",
      },
    ],
  },
  {
    id: "generated-files",
    severity: "info",
    needsHuman: false,
    title: "Generated or minified artifacts were skipped",
    summary: "Detected generated, minified, or source-map files that were not text-edited.",
    why: "Generated outputs should be rebuilt from source after applying the rebrand.",
    triggerSurfaces: ["generated"],
    autofix: "none",
    remediation: [
      {
        step: "Run your project build command to regenerate dist/compiled artifacts.",
        docs: "docs/advisories.md#generated-files",
      },
    ],
  },
  {
    id: "registry-name",
    severity: "info",
    needsHuman: true,
    title: "Check package registry availability before publishing",
    summary:
      "Manifest package names changed; verify availability on npm, PyPI, or crates.io before release.",
    why: "Publishing under an existing package name or unowned scope will fail or conflict with an unrelated project.",
    triggerOnPublishManifest: true,
    autofix: "none",
    remediation: [
      {
        step: "Check package and scope availability on your target registry prior to publishing.",
        docs: "docs/advisories.md#registry-name",
      },
    ],
  },
  {
    id: "license-and-attribution",
    severity: "info",
    needsHuman: false,
    title: "License and attribution notices preserved",
    summary:
      "Protected open-source license files and copyright/attribution lines were left byte-identical.",
    why: "Permissive licenses (MIT, Apache-2.0, BSD) require retaining original copyright and license notices.",
    triggerSurfaces: ["legal", "attribution"],
    autofix: "none",
    remediation: [
      {
        step: "Keep preserved upstream copyright notices intact alongside your own license notice.",
        docs: "docs/advisories.md#license-and-attribution",
      },
    ],
  },
  {
    id: "trademark-note",
    severity: "info",
    needsHuman: false,
    title: "Trademark and naming clearance reminder (not legal advice)",
    summary:
      "Verify that your chosen new brand name and visual marks do not infringe existing trademarks.",
    why: "Automated rebranding only changes code and filenames; trademark clearance is a human responsibility. This notice is informational and not legal advice.",
    triggerAlways: true,
    autofix: "none",
    remediation: [
      {
        step: "Verify trademark and domain clearance for your new brand before public launch.",
        docs: "docs/advisories.md#trademark-note",
      },
    ],
  },
  {
    id: "stale-decisions",
    severity: "warn",
    needsHuman: false,
    title: "Stale entries in decisions file",
    summary: "One or more recorded decisions no longer match any occurrence in the repository.",
    why: "Stale decisions accumulate clutter and can silently match unrelated future additions.",
    triggerOnStaleDecisions: true,
    autofix: "none",
    remediation: [
      {
        step: "Review and prune unmatched entries from `rebadge.decisions.jsonc`.",
        docs: "docs/advisories.md#stale-decisions",
      },
    ],
  },
];
