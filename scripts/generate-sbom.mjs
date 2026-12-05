#!/usr/bin/env node
/**
 * Generate a lightweight CycloneDX 1.5 JSON SBOM from workspace package.json files.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const components = [];
const packagesDir = path.join(root, "packages");

for (const entry of fs
  .readdirSync(packagesDir, { withFileTypes: true })
  .sort((a, b) => a.name.localeCompare(b.name))) {
  if (!entry.isDirectory()) continue;
  const pkgPath = path.join(packagesDir, entry.name, "package.json");
  if (!fs.existsSync(pkgPath)) continue;
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (pkg.private) continue;
  components.push({
    type: "library",
    name: pkg.name,
    version: pkg.version,
    licenses: [{ license: { id: pkg.license ?? "MIT" } }],
    purl: `pkg:npm/${pkg.name.replace("@", "%40")}@${pkg.version}`,
  });
}

const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  version: 1,
  metadata: {
    component: {
      type: "application",
      name: "rebadge",
      version: "0.1.0",
      licenses: [{ license: { id: "MIT" } }],
    },
  },
  components,
};

process.stdout.write(`${JSON.stringify(sbom, null, 2)}\n`);
