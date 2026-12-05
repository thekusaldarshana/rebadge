#!/usr/bin/env node
/**
 * Architecture boundary & knowledge-literal checker (P0.08, 02-architecture.md, 12-engineering-standards.md).
 * Enforces:
 * 1. Package dependency matrix (no forbidden workspace imports; no prod package imports testkit).
 * 2. Pure core: packages/core/src must not import Node I/O modules.
 * 3. Adapters VFS discipline: packages/adapters/src must not import node:fs / child_process directly.
 * 4. Knowledge lives in data: packages/core/src must not contain forbidden knowledge literals.
 * 5. File length limit (< 800 lines per production file).
 */
import fs from "node:fs";
import path from "node:path";

const IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
const STRING_LITERAL_RE = /(["'`])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;

/**
 * Walk a directory and return all `.ts` non-test source files.
 * @param {string} dir
 * @returns {string[]}
 */
function collectSourceFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out.sort();
}

/**
 * Run boundary checks against a workspace root using a catalog object.
 * @param {string} repoRoot
 * @param {{
 *   forbiddenInCore: string[],
 *   forbiddenNodeModulesInCore: string[],
 *   forbiddenNodeModulesInAdapters: string[],
 *   allowedPackageDependencies: Record<string, string[]>,
 *   maxFileLines: number
 * }} catalog
 * @returns {string[]}
 */
export function checkBoundaries(repoRoot, catalog) {
  const violations = [];
  const packagesDir = path.join(repoRoot, "packages");
  if (!fs.existsSync(packagesDir)) return violations;

  const forbiddenCoreMods = new Set(catalog.forbiddenNodeModulesInCore);
  const forbiddenAdapterMods = new Set(catalog.forbiddenNodeModulesInAdapters);
  const forbiddenCoreLiterals = new Set(catalog.forbiddenInCore);

  for (const pkgName of Object.keys(catalog.allowedPackageDependencies)) {
    const allowedWs = new Set(catalog.allowedPackageDependencies[pkgName] ?? []);
    const srcDir = path.join(packagesDir, pkgName, "src");
    const files = collectSourceFiles(srcDir);

    for (const file of files) {
      const rel = path.relative(repoRoot, file).split(path.sep).join("/");
      const content = fs.readFileSync(file, "utf8");
      const lines = content.split(/\r?\n/);

      if (lines.length > catalog.maxFileLines) {
        violations.push(
          `${rel}: exceeds max file length (${lines.length} > ${catalog.maxFileLines} lines)`,
        );
      }

      for (const match of content.matchAll(IMPORT_RE)) {
        const spec = match[1] ?? match[2];
        if (!spec) continue;

        if (spec.startsWith("@rebadge/")) {
          const wsPkg = spec.split("/").slice(0, 2).join("/");
          if (!allowedWs.has(wsPkg)) {
            violations.push(`${rel}: forbidden workspace import '${spec}' in package '${pkgName}'`);
          }
        }
        if (pkgName === "core" && forbiddenCoreMods.has(spec)) {
          violations.push(`${rel}: pure core must not import runtime/I/O module '${spec}'`);
        }
        if (pkgName === "adapters" && forbiddenAdapterMods.has(spec)) {
          violations.push(`${rel}: adapter must use VFS port, not direct '${spec}'`);
        }
      }

      if (pkgName === "core") {
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? "";
          if (line.trim().startsWith("//") || line.trim().startsWith("*")) continue;
          for (const litMatch of line.matchAll(STRING_LITERAL_RE)) {
            const val = litMatch[2];
            if (val !== undefined && forbiddenCoreLiterals.has(val)) {
              violations.push(
                `${rel}:${i + 1}: forbidden knowledge literal '${val}' in core (move to presets data)`,
              );
            }
          }
        }
      }
    }
  }

  return violations;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.cwd();
  const catalogPath = path.join(root, "scripts/knowledge-literals.json");
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const violations = checkBoundaries(root, catalog);
  if (violations.length > 0) {
    process.stderr.write(`check-boundaries failed (${violations.length} violation(s)):\n`);
    for (const v of violations) process.stderr.write(`  - ${v}\n`);
    process.exit(1);
  }
  process.stdout.write(
    "check-boundaries ok: architecture boundaries and pure-core rules verified.\n",
  );
}
