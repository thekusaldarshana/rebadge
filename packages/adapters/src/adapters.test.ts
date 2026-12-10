import { describe, expect, it } from "vitest";
import {
  applyPlan,
  buildPlan,
  decodeBytes,
  FakeVcs,
  MemoryFileSystem,
  verifyRepo,
} from "@rebadge/engine";
import { ALL_ADAPTERS } from "./index.js";

async function seedRepo(
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<{ vfs: MemoryFileSystem; vcs: FakeVcs }> {
  const vfs = new MemoryFileSystem("/fixture");
  const enc = new TextEncoder();
  for (const [relPath, content] of Object.entries(files)) {
    const bytes = typeof content === "string" ? enc.encode(content) : content;
    await vfs.writeBytesAtomic(relPath, bytes);
  }
  const vcs = new FakeVcs({ isRepo: false });
  return { vfs, vcs };
}

describe("@rebadge/adapters — Phase 4 ecosystem adapters & advisories", () => {
  it("node adapter rewrites pnpm monorepo scopes consistently, preserves author, reviews external deps, and flags stale lockfile (P4.02, P4.03)", async () => {
    const { vfs, vcs } = await seedRepo({
      "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
      "package.json": JSON.stringify(
        {
          name: "@acme-cloud/root",
          private: true,
          author: "Acme Cloud Maintainers",
          homepage: "https://acme-cloud.example",
          dependencies: {
            "@acme-cloud/core": "workspace:*",
            "acme-cloud-external": "^2.0.0",
          },
        },
        null,
        2,
      ),
      "packages/core/package.json": JSON.stringify(
        {
          name: "@acme-cloud/core",
          bin: { "acme-cloud": "./dist/cli.js" },
        },
        null,
        2,
      ),
      "packages/app/src/index.ts": `import { run } from "@acme-cloud/core";\nexport const title = "Acme Cloud";\n`,
      "pnpm-lock.yaml": `lockfileVersion: '9.0'\nimporters:\n  packages/core:\n    name: '@acme-cloud/core'\n`,
    });

    const res = await buildPlan({
      vfs,
      vcs,
      adapters: ALL_ADAPTERS,
      cliOverrides: { from: "Acme Cloud", to: "Northstar", presets: ["node-monorepo"] },
    });

    expect(res.adapterDetections.some((d) => d.adapterId === "node")).toBe(true);
    // Lockfile must never be text-edited (I14)
    expect(res.plan.files.some((f) => f.path === "pnpm-lock.yaml")).toBe(false);
    expect(res.plan.regenerate.some((r) => r.path === "pnpm-lock.yaml")).toBe(true);

    // External dep & homepage routed to review; author protected
    const rootOccs = res.occurrences.filter((o) => o.where.file === "package.json");
    expect(
      rootOccs.some(
        (o) =>
          o.context.structuredPath === "dependencies.acme-cloud-external" &&
          o.decision?.action === "review",
      ),
    ).toBe(true);
    expect(
      rootOccs.some(
        (o) => o.context.structuredPath === "author" && o.decision?.action === "protect",
      ),
    ).toBe(true);

    // Apply with allowOpenReview=true to inspect rewritten manifests & verify lockfile freshness check
    await applyPlan(res.plan, { vfs, vcs, allowOpenReview: true });
    const rootAfter = decodeBytes(await vfs.readBytes("package.json")).text ?? "";
    expect(rootAfter).toContain('"@northstar/root"');
    expect(rootAfter).toContain('"@northstar/core": "workspace:*"');
    expect(rootAfter).toContain('"author": "Acme Cloud Maintainers"');

    const verify = await verifyRepo({
      vfs,
      vcs,
      adapters: ALL_ADAPTERS,
      cliOverrides: { from: "Acme Cloud", to: "Northstar", presets: ["node-monorepo"] },
    });
    const lockCheck = verify.adapterChecks.find((c) => c.id === "node.lockfile-freshness");
    expect(lockCheck?.passed).toBe(false);
    const wsCheck = verify.adapterChecks.find((c) => c.id === "node.workspace-scope-consistency");
    expect(wsCheck?.passed).toBe(true);
  });

  it("electron adapter rewrites appId/productName/schemes, reviews publish feed, and fires identity advisories (P4.04)", async () => {
    const { vfs, vcs } = await seedRepo({
      "package.json": JSON.stringify({
        name: "acme-desktop",
        devDependencies: { electron: "^32.0.0" },
      }),
      "electron-builder.json": JSON.stringify(
        {
          appId: "com.acmecloud.desktop",
          productName: "Acme Cloud",
          artifactName: "acme-cloud-${version}.${ext}",
          protocols: [{ name: "Acme Link", schemes: ["acme-cloud"] }],
          publish: [{ provider: "github", owner: "acme-cloud", repo: "acme-cloud-desktop" }],
        },
        null,
        2,
      ),
    });

    const res = await buildPlan({
      vfs,
      vcs,
      adapters: ALL_ADAPTERS,
      cliOverrides: { from: "Acme Cloud", to: "Northstar", presets: ["electron"] },
    });

    expect(res.adapterDetections.some((d) => d.adapterId === "electron")).toBe(true);
    const advIds = new Set(res.plan.advisories.map((a) => a.id));
    expect(advIds.has("bundle-identity")).toBe(true);
    expect(advIds.has("url-scheme")).toBe(true);
    expect(advIds.has("update-feed-and-signing")).toBe(true);
    // Identity advisories flagged needsHuman
    expect(res.plan.advisories.find((a) => a.id === "bundle-identity")?.needsHuman).toBe(true);

    // publish fields routed to review
    expect(
      res.occurrences.some((o) => o.surface === "update-feed" && o.decision?.action === "review"),
    ).toBe(true);
  });

  it("expo adapter rewrites app.json & protects external EAS projectId (P4.05)", async () => {
    const { vfs, vcs } = await seedRepo({
      "app.json": JSON.stringify(
        {
          expo: {
            name: "Acme Cloud",
            slug: "acme-cloud",
            scheme: "acme-cloud",
            ios: { bundleIdentifier: "com.acmecloud.mobile" },
            android: { package: "com.acmecloud.mobile" },
            extra: { eas: { projectId: "acme-cloud-eas-1234" } },
          },
        },
        null,
        2,
      ),
      "ios/App/Info.plist": `<key>CFBundleIdentifier</key>\n<string>com.acmecloud.mobile</string>\n`,
    });

    const res = await buildPlan({
      vfs,
      vcs,
      adapters: ALL_ADAPTERS,
      cliOverrides: { from: "Acme Cloud", to: "Northstar", presets: ["expo"] },
    });

    expect(res.adapterDetections.some((d) => d.adapterId === "expo")).toBe(true);
    // EAS projectId protected
    expect(
      res.occurrences.some(
        (o) =>
          o.context.structuredPath === "expo.extra.eas.projectId" &&
          o.decision?.action === "protect",
      ),
    ).toBe(true);

    await applyPlan(res.plan, { vfs, vcs, allowOpenReview: true });
    const appJson = decodeBytes(await vfs.readBytes("app.json")).text ?? "";
    expect(appJson).toContain('"name": "Northstar"');
    expect(appJson).toContain('"scheme": "northstar"');
    expect(appJson).toContain('"projectId": "acme-cloud-eas-1234"');
  });

  it("docker and github-actions adapters protect secrets/vars and review external registry images (P4.06)", async () => {
    const { vfs, vcs } = await seedRepo({
      Dockerfile: `FROM ghcr.io/acme-cloud/base:latest\nLABEL app="acme-cloud"\n`,
      "docker-compose.yml": [
        "services:",
        "  acme-cloud-api:",
        "    image: ghcr.io/acme-cloud/server:latest",
        "    container_name: acme-cloud-api",
        "",
      ].join("\n"),
      ".github/workflows/ci.yml": [
        "name: Acme Cloud CI",
        "on: [push]",
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    env:",
        "      TOKEN: ${{ secrets.ACME_CLOUD_DEPLOY_TOKEN }}",
        "      REGION: ${{ vars.ACME_CLOUD_REGION }}",
        "",
      ].join("\n"),
    });

    const res = await buildPlan({
      vfs,
      vcs,
      adapters: ALL_ADAPTERS,
      cliOverrides: { from: "Acme Cloud", to: "Northstar", presets: ["docker", "github-actions"] },
    });

    expect(res.adapterDetections.some((d) => d.adapterId === "docker")).toBe(true);
    expect(res.adapterDetections.some((d) => d.adapterId === "github-actions")).toBe(true);

    // GitHub secrets/vars MUST NOT be auto-rewritten
    const secretOccs = res.occurrences.filter((o) => o.surface === "ci-secret");
    expect(secretOccs.length).toBeGreaterThanOrEqual(2);
    expect(secretOccs.every((o) => o.decision?.action === "review")).toBe(true);
    expect(res.plan.advisories.some((a) => a.id === "ci-secrets-and-vars")).toBe(true);

    // External docker registry image routed to review
    expect(
      res.occurrences.some(
        (o) =>
          o.where.file === "docker-compose.yml" &&
          o.surface === "url-external" &&
          o.decision?.action === "review",
      ),
    ).toBe(true);
  });

  it("emits runtime-state, env-var, SVG wordmark visual review, generated-file, and license-and-attribution advisories (P4.08, P4.10)", async () => {
    const { vfs, vcs } = await seedRepo({
      LICENSE: "MIT License\nCopyright (c) 2024 Acme Cloud Inc.\n",
      "src/paths.ts": [
        'import os from "node:os";',
        'import path from "node:path";',
        'export const stateDir = path.join(os.homedir(), ".acme-cloud");',
        "export const token = process.env.ACME_CLOUD_API_KEY;",
      ].join("\n"),
      "graphics/wordmark.svg": `<svg><text>Acme Cloud</text></svg>\n`,
      "assets/acme-cloud-icon.png": new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
      ]),
      "src/generated.ts": `// @generated by codegen\nexport const x = "Acme Cloud";\n`,
    });

    const res = await buildPlan({
      vfs,
      vcs,
      adapters: ALL_ADAPTERS,
      cliOverrides: { from: "Acme Cloud", to: "Northstar", presets: ["oss-attribution"] },
    });

    const advMap = new Map(res.plan.advisories.map((a) => [a.id, a]));
    expect(advMap.has("runtime-state-path")).toBe(true);
    expect(advMap.get("runtime-state-path")?.remediation[0]?.snippet).toContain(
      "migrateLegacyStateDir",
    );
    expect(advMap.has("env-var-prefix")).toBe(true);
    expect(advMap.has("binary-brand-assets")).toBe(true);
    expect(
      advMap.get("binary-brand-assets")?.evidence.some((e) => e.file === "graphics/wordmark.svg"),
    ).toBe(true);
    expect(
      advMap
        .get("binary-brand-assets")
        ?.evidence.some((e) => e.file === "assets/acme-cloud-icon.png"),
    ).toBe(true);
    expect(advMap.has("generated-files")).toBe(true);
    expect(advMap.has("license-and-attribution")).toBe(true);

    // SVG wordmark is ALSO rewritten as text
    await applyPlan(res.plan, { vfs, vcs, allowOpenReview: true });
    const svgAfter = decodeBytes(await vfs.readBytes("graphics/wordmark.svg")).text ?? "";
    expect(svgAfter).toContain("<text>Northstar</text>");
    // LICENSE remains byte-identical
    const licAfter = decodeBytes(await vfs.readBytes("LICENSE")).text ?? "";
    expect(licAfter).toContain("Copyright (c) 2024 Acme Cloud Inc.");
  });

  it("detects monorepo Electron/Expo packages and ranks project Dockerfiles ahead of hidden/vendored paths", async () => {
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "acme-cloud-monorepo", private: true }),
      "apps/desktop/package.json": JSON.stringify({
        name: "@acmecloud/desktop",
        devDependencies: { electron: "^35.0.0", "electron-builder": "^25.0.0" },
        build: {
          appId: "com.owner.acme-cloud",
          notarize: true,
        },
      }),
      "apps/mobile/app.config.ts": [
        "export default {",
        '  name: "Acme Cloud",',
        '  scheme: "acme-cloud",',
        '  ios: { bundleIdentifier: "com.owner.acme-cloud" },',
        '  extra: { eas: { projectId: "1111-2222" } },',
        "};",
      ].join("\n"),
      "deploy/docker/Dockerfile": "FROM node:22-alpine\nLABEL org.acme-cloud=1\n",
    };
    for (let i = 0; i < 12; i++) {
      const idx = String(i).padStart(2, "0");
      files[`.cache-sub/repo-${idx}/Dockerfile`] = "FROM scratch\n";
    }

    const { vfs, vcs } = await seedRepo(files);
    const res = await buildPlan({
      vfs,
      vcs,
      adapters: ALL_ADAPTERS,
      cliOverrides: { from: "Acme Cloud", to: "Northstar" },
    });

    const byId = new Map(res.adapterDetections.map((d) => [d.adapterId, d]));
    expect(byId.get("electron")?.evidence).toContain("apps/desktop/package.json#electron");
    expect(byId.get("expo")?.evidence).toContain("apps/mobile/app.config.ts");
    expect(byId.get("docker")?.evidence[0]).toBe("deploy/docker/Dockerfile");

    const advIds = new Set(res.plan.advisories.map((a) => a.id));
    expect(advIds.has("bundle-identity")).toBe(true);
    expect(advIds.has("url-scheme")).toBe(true);
    expect(advIds.has("update-feed-and-signing")).toBe(true);
  });
});
