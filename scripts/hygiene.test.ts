import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { checkPlans } from "./plans-check.mjs";
import { scanSuppressions } from "./check-suppressions.mjs";
import { checkBoundaries } from "./check-boundaries.mjs";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("plans-check (P0.07)", () => {
  it("passes on the repository plans/", () => {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const result = checkPlans(path.join(repoRoot, "plans"));
    expect(result.errors).toEqual([]);
    expect(result.stats.tasks).toBeGreaterThan(50);
  });

  it("fails on missing frontmatter, broken links, duplicate IDs, missing completion date, and board mismatch", () => {
    const dir = makeTempDir("rebadge-plans-");
    fs.mkdirSync(path.join(dir, "phases"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "plan.md"),
      [
        "---",
        "title: Test plan",
        "status: active",
        "updated: 2026-12-05",
        "---",
        "| Phase | Goal | Status | Progress |",
        "| --- | --- | --- | --- |",
        "| [P0](phases/p0.md) | Goal | todo | 0/1 |",
        "[broken](does-not-exist.md)",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(dir, "phases/p0.md"),
      ["# Missing frontmatter", "- [x] P0.01 Done without date", "- [ ] P0.01 Duplicate ID"].join(
        "\n",
      ),
    );
    const result = checkPlans(dir);
    expect(result.errors.some((e) => e.includes("missing YAML frontmatter"))).toBe(true);
    expect(result.errors.some((e) => e.includes("broken relative link"))).toBe(true);
    expect(result.errors.some((e) => e.includes("duplicate task ID"))).toBe(true);
    expect(result.errors.some((e) => e.includes("must include completion date"))).toBe(true);
    expect(result.errors.some((e) => e.includes("board count"))).toBe(true);
  });
});

describe("check-suppressions (P0.04)", () => {
  it("detects suppression directives and unsafe casts", () => {
    const dir = makeTempDir("rebadge-supp-");
    const badFile = path.join(dir, "bad.ts");
    const directive = ["@", "ts-ignore"].join("");
    fs.writeFileSync(badFile, `// ${directive}\nexport const x = 1;\n`);
    const violations = scanSuppressions([dir]);
    expect(violations.length).toBe(1);
    expect(violations[0]).toContain("ts-ignore");
  });
});

describe("check-boundaries (P0.08)", () => {
  it("rejects node:fs import and forbidden knowledge literals inside core", () => {
    const dir = makeTempDir("rebadge-bound-");
    const coreSrc = path.join(dir, "packages/core/src");
    fs.mkdirSync(coreSrc, { recursive: true });
    fs.writeFileSync(
      path.join(coreSrc, "bad.ts"),
      `import fs from "node:fs";\nexport const ext = ".md";\nexport const f = fs;\n`,
    );
    const catalogPath = path.resolve(import.meta.dirname, "knowledge-literals.json");
    const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    const violations = checkBoundaries(dir, catalog);
    expect(violations.some((v) => v.includes("node:fs"))).toBe(true);
    expect(violations.some((v) => v.includes(".md"))).toBe(true);
  });
});

describe("property testing harness (P0.05)", () => {
  it("runs fast-check properties cleanly", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(s.normalize("NFC").normalize("NFC")).toBe(s.normalize("NFC"));
      }),
    );
  });
});
