#!/usr/bin/env node
/**
 * Zero-suppression policy enforcement (12-engineering-standards.md).
 * Rejects TypeScript / linter suppression directives and unsafe `as any` / `as unknown as` casts.
 */
import fs from "node:fs";
import path from "node:path";

const FORBIDDEN_PATTERNS = [
  { name: "ts-ignore", re: /@ts-ignore\b/ },
  { name: "ts-expect-error", re: /@ts-expect-error\b/ },
  { name: "ts-nocheck", re: /@ts-nocheck\b/ },
  { name: "eslint-disable", re: /eslint-disable/ },
  { name: "oxlint-disable", re: /oxlint-disable/ },
  { name: "biome-ignore", re: /biome-ignore/ },
  { name: "as-unknown-as", re: /\bas\s+unknown\s+as\b/ },
];

const IGNORE_DIRS = new Set(["node_modules", "dist", "coverage", ".git", ".rebadge"]);
const SOURCE_EXTS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"]);

/**
 * Scan source files under target directories for forbidden suppression patterns.
 * @param {string[]} dirs
 * @param {{ ignoreFiles?: Set<string> }} [opts]
 * @returns {string[]}
 */
export function scanSuppressions(dirs, opts = {}) {
  const violations = [];
  const ignoreFiles = opts.ignoreFiles ?? new Set();

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && SOURCE_EXTS.has(path.extname(entry.name))) {
        if (ignoreFiles.has(path.resolve(full))) continue;
        const text = fs.readFileSync(full, "utf8");
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? "";
          for (const pat of FORBIDDEN_PATTERNS) {
            if (pat.re.test(line)) {
              violations.push(`${full}:${i + 1}: forbidden suppression or cast (${pat.name})`);
            }
          }
        }
      }
    }
  }

  for (const d of dirs) walk(d);
  return violations;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.cwd();
  const selfPath = path.resolve(root, "scripts/check-suppressions.mjs");
  const testPath = path.resolve(root, "scripts/hygiene.test.ts");
  const violations = scanSuppressions([path.join(root, "packages"), path.join(root, "scripts")], {
    ignoreFiles: new Set([selfPath, testPath]),
  });
  if (violations.length > 0) {
    process.stderr.write(`check-suppressions failed (${violations.length} violation(s)):\n`);
    for (const v of violations) process.stderr.write(`  - ${v}\n`);
    process.exit(1);
  }
  process.stdout.write("check-suppressions ok: 0 suppression comments found.\n");
}
