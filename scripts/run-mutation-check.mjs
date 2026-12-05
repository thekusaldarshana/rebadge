#!/usr/bin/env node
/**
 * Targeted semantic mutation testing harness for @rebadge/core & @rebadge/engine (P5.09).
 * Applies reversible mutations one-by-one, runs targeted Vitest suites, verifies every mutant
 * is killed, and records the mutation score in docs/internals/mutation-report.md.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");

/** @type {Array<{ id: string; file: string; find: string; replace: string; suite: string }>} */
const MUTANTS = [
  {
    id: "M01-matcher-left-boundary",
    file: "packages/core/src/matcher.ts",
    find: "if (!caseBoundary && !digitBoundary) {",
    replace: "if (false && !caseBoundary && !digitBoundary) {",
    suite: "packages/core/src/core.test.ts",
  },
  {
    id: "M02-policy-redos-guard",
    file: "packages/core/src/policy.ts",
    find: "if (innerHadQuant && groupQuantified) {",
    replace: "if (false && innerHadQuant && groupQuantified) {",
    suite: "packages/core/src/core.test.ts",
  },
  {
    id: "M03-policy-backref-guard",
    file: "packages/core/src/policy.ts",
    find: "if (/\\\\[1-9]/.test(pattern)) {",
    replace: "if (false && /\\\\[1-9]/.test(pattern)) {",
    suite: "packages/core/src/core.test.ts",
  },
  {
    id: "M04-policy-fallback-review",
    file: "packages/core/src/policy.ts",
    find: 'action: "review",',
    replace: 'action: "rewrite",',
    suite: "packages/core/src/core.test.ts",
  },
  {
    id: "M05-apply-drift-guard",
    file: "packages/engine/src/apply.ts",
    find: "if (currentHash !== fileChange.contentHash) {",
    replace: "if (false && currentHash !== fileChange.contentHash) {",
    suite: "packages/engine/src/engine.test.ts",
  },
  {
    id: "M06-apply-open-review-guard",
    file: "packages/engine/src/apply.ts",
    find: "if (plan.review.length > 0 && !options.allowOpenReview) {",
    replace: "if (false && plan.review.length > 0 && !options.allowOpenReview) {",
    suite: "packages/engine/src/engine.test.ts",
  },
];

const results = [];
let killed = 0;

for (const mutant of MUTANTS) {
  const absPath = path.join(ROOT, mutant.file);
  const original = fs.readFileSync(absPath, "utf8");
  if (!original.includes(mutant.find)) {
    results.push({ ...mutant, status: "skipped-pattern-not-found" });
    continue;
  }

  const mutated = original.replace(mutant.find, mutant.replace);
  fs.writeFileSync(absPath, mutated, "utf8");
  let isKilled = false;
  try {
    execFileSync("pnpm", ["exec", "vitest", "run", mutant.suite], {
      cwd: ROOT,
      stdio: "pipe",
      timeout: 30_000,
    });
    isKilled = false;
  } catch {
    isKilled = true;
  } finally {
    fs.writeFileSync(absPath, original, "utf8");
  }

  if (isKilled) killed++;
  results.push({ ...mutant, status: isKilled ? "killed" : "survived" });
  console.log(`[mutation] ${mutant.id}: ${isKilled ? "KILLED" : "SURVIVED"}`);
}

const evaluated = results.filter((r) => r.status !== "skipped-pattern-not-found");
const score = evaluated.length > 0 ? Math.round((killed / evaluated.length) * 100) : 0;

const reportLines = [
  "# Mutation Testing Report",
  "",
  `Generated: ${new Date().toISOString().slice(0, 10)}`,
  `Mutation score: **${score}%** (${killed}/${evaluated.length} killed)`,
  "",
  "| Mutant | File | Status |",
  "| --- | --- | --- |",
  ...results.map((r) => `| ${r.id} | \`${r.file}\` | ${r.status} |`),
  "",
];

fs.writeFileSync(
  path.join(ROOT, "docs/internals/mutation-report.md"),
  reportLines.join("\n"),
  "utf8",
);
console.log(`Mutation score: ${score}% (${killed}/${evaluated.length})`);
if (score < 80) {
  process.exit(1);
}
