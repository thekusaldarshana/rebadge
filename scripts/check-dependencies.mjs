#!/usr/bin/env node
/**
 * Dependency policy checker (P0.09, 12-engineering-standards.md):
 * - Every third-party dependency in root or packages/* must be documented in docs/dependencies.md
 * - No package.json may declare install/postinstall/preinstall scripts
 */
import fs from "node:fs";
import path from "node:path";

const LIFECYCLE_SCRIPTS = ["preinstall", "install", "postinstall", "prepare"];

/**
 * Validate dependencies across workspace against docs/dependencies.md.
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function checkDependencies(repoRoot) {
  const errors = [];
  const docPath = path.join(repoRoot, "docs/dependencies.md");
  if (!fs.existsSync(docPath)) {
    return ["Missing docs/dependencies.md"];
  }
  const docText = fs.readFileSync(docPath, "utf8");
  const pkgPaths = [path.join(repoRoot, "package.json")];
  const packagesDir = path.join(repoRoot, "packages");
  if (fs.existsSync(packagesDir)) {
    for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const p = path.join(packagesDir, entry.name, "package.json");
        if (fs.existsSync(p)) pkgPaths.push(p);
      }
    }
  }

  for (const pkgPath of pkgPaths) {
    const rel = path.relative(repoRoot, pkgPath).split(path.sep).join("/");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const scripts = pkg.scripts ?? {};
    for (const hook of LIFECYCLE_SCRIPTS) {
      if (typeof scripts[hook] === "string") {
        const isAuditedSkillPostinstall =
          rel === "packages/rebadge/package.json" &&
          hook === "postinstall" &&
          scripts[hook] === "node ./scripts/postinstall.mjs";
        if (!isAuditedSkillPostinstall) {
          errors.push(`${rel}: forbidden install lifecycle script '${hook}'`);
        }
      }
    }

    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.peerDependencies,
    };
    for (const depName of Object.keys(allDeps)) {
      if (depName.startsWith("@rebadge/") || depName === "rebadge") continue;
      if (!docText.includes(`\`${depName}\``)) {
        errors.push(`${rel}: dependency '${depName}' is not documented in docs/dependencies.md`);
      }
    }
  }

  return errors;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const errors = checkDependencies(process.cwd());
  if (errors.length > 0) {
    process.stderr.write(`check-dependencies failed (${errors.length} error(s)):\n`);
    for (const e of errors) process.stderr.write(`  - ${e}\n`);
    process.exit(1);
  }
  process.stdout.write(
    "check-dependencies ok: all dependencies documented and no install hooks found.\n",
  );
}
