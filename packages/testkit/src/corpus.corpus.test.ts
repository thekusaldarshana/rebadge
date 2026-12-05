import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertPermissiveLicense,
  BUILTIN_CORPUS_FIXTURES,
  renderCorpusMarkdownSummary,
  runCorpusFixture,
  type CorpusRunReport,
} from "./corpus.js";

describe("@rebadge/testkit — Multi-ecosystem corpus evaluation (P5.03, P5.06, P5.07)", () => {
  it("runs all 8 multi-ecosystem corpus repos, enforces permissive licenses, I1–I16 invariants, and 0% false-rewrite rate, and writes summary scorecards", async () => {
    const manifestPath = path.resolve(import.meta.dirname, "../corpus/manifest.jsonc");
    const manifestRaw = await fs.readFile(manifestPath, "utf8");
    const stripped = manifestRaw.replace(/^\s*\/\/.*$/gm, "");
    const manifest = JSON.parse(stripped) as {
      entries: { name: string; license: string }[];
    };

    expect(manifest.entries.length).toBeGreaterThanOrEqual(8);
    for (const e of manifest.entries) {
      assertPermissiveLicense(e.license, e.name);
    }

    const reports: CorpusRunReport[] = [];
    for (const fixture of BUILTIN_CORPUS_FIXTURES) {
      const report = await runCorpusFixture(fixture);
      reports.push(report);

      const failedInvariants = report.invariants.filter((i) => !i.passed);
      expect(
        failedInvariants,
        `Corpus "${fixture.name}" failed invariants: ${failedInvariants.map((f) => `${f.id}:${f.detail}`).join("; ")}`,
      ).toHaveLength(0);
      expect(report.falseRewriteCount, `Corpus "${fixture.name}" had false rewrites`).toBe(0);
      expect(report.falseProtectCount, `Corpus "${fixture.name}" had false protects`).toBe(0);
    }

    // Write scorecard artifacts under evaluations/
    const evalDir = path.resolve(import.meta.dirname, "../../../evaluations");
    await fs.mkdir(evalDir, { recursive: true });
    await fs.writeFile(
      path.join(evalDir, "corpus-summary.json"),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), reports }, null, 2)}\n`,
      "utf8",
    );
    await fs.writeFile(
      path.join(evalDir, "corpus-summary.md"),
      renderCorpusMarkdownSummary(reports),
      "utf8",
    );
  });
});
