#!/usr/bin/env node
/**
 * Performance benchmark suite (P1.11, P2.12, P5.10).
 * Verifies:
 * 1. Core matcher throughput on 10 MB synthetic text (< 1,500 ms).
 * 2. Engine 3,000-file synthetic repo plan (< 2,000 ms), apply (< 3,000 ms), peak RSS (< 500 MB).
 */
import { performance } from "node:perf_hooks";
import { compileMatcher, matchText, normalizeBrandSpec } from "../packages/core/dist/index.js";
import { applyPlan, buildPlan, MemoryFileSystem, undoPlan } from "../packages/engine/dist/index.js";

function runMatcherBenchmark() {
  const brand = normalizeBrandSpec({
    name: { words: ["orbit", "bot"] },
    aliases: [{ words: ["orbit"] }, { words: ["orbit", "engine"] }],
    extras: { reverseDns: "dev.example.orbit", scope: "@orbit" },
  });

  const matcher = compileMatcher(brand, [{ from: "orbitFeedbackUi", to: "solarFeedbackUi" }]);

  const chunk =
    'import { OrbitBotClient } from "@orbit/core";\n' +
    'const ORBIT_HOME = "~/.orbit"; // orbit-bot config and orbitFeedbackUi\n' +
    "function runOrbitEngine(morbit: string, orbits: number) { return morbit + orbits; }\n";

  const repeatCount = Math.ceil((10 * 1024 * 1024) / Buffer.byteLength(chunk, "utf8"));
  const bigText = chunk.repeat(repeatCount);
  const sizeMb = (Buffer.byteLength(bigText, "utf8") / (1024 * 1024)).toFixed(2);

  matchText(chunk.repeat(100), matcher);

  const t0 = performance.now();
  const matches = matchText(bigText, matcher);
  const matcherMs = performance.now() - t0;
  const mbPerSec = (Number(sizeMb) / (matcherMs / 1000)).toFixed(1);

  process.stdout.write(
    `Matcher benchmark: ${sizeMb} MB, ${matches.length.toLocaleString()} matches in ${matcherMs.toFixed(1)} ms (${mbPerSec} MB/s)\n`,
  );

  if (matcherMs > 1500) {
    process.stderr.write(
      `Matcher benchmark exceeded budget: ${matcherMs.toFixed(1)} ms > 1500 ms\n`,
    );
    process.exit(1);
  }
}

async function runRepoBenchmark() {
  const vfs = new MemoryFileSystem("/bench-repo");
  const enc = new TextEncoder();
  const FILE_COUNT = 3000;
  const fileTemplate = (i) =>
    `// Module ${i}\nexport const acmeService${i} = "Acme Cloud";\nexport function runAcmeCloud${i}() { return "acme-cloud-${i}"; }\n`;

  for (let i = 0; i < FILE_COUNT; i++) {
    const bucket = Math.floor(i / 100);
    const content =
      i % 5 === 0 ? fileTemplate(i) : `// Neutral module ${i}\nexport const value${i} = ${i};\n`;
    await vfs.writeBytesAtomic(`packages/mod-${bucket}/src/file-${i}.ts`, enc.encode(content));
  }

  const inlineConfig = {
    version: 1,
    from: { name: "Acme Cloud" },
    to: { name: "Northstar" },
    presets: ["oss-attribution", "node-monorepo"],
  };

  const pStart = performance.now();
  const planRes = await buildPlan({ vfs, inlineConfig });
  const planMs = performance.now() - pStart;

  const aStart = performance.now();
  await applyPlan(planRes.plan, { vfs, allowOpenReview: true });
  const applyMs = performance.now() - aStart;

  const uStart = performance.now();
  await undoPlan({ vfs, planHash: planRes.plan.planHash });
  const undoMs = performance.now() - uStart;

  const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;

  process.stdout.write(
    `3k-file repo benchmark: ${FILE_COUNT} files (${planRes.plan.summary.filesChanged} changed, ${planRes.plan.summary.occurrencesTotal} occurrences) — plan ${planMs.toFixed(1)} ms, apply ${applyMs.toFixed(1)} ms, undo ${undoMs.toFixed(1)} ms, RSS ${rssMb} MB\n`,
  );

  if (planMs > 2000) {
    process.stderr.write(`3k-file plan exceeded budget: ${planMs.toFixed(1)} ms > 2000 ms\n`);
    process.exit(1);
  }
  if (applyMs > 3000) {
    process.stderr.write(`3k-file apply exceeded budget: ${applyMs.toFixed(1)} ms > 3000 ms\n`);
    process.exit(1);
  }
  if (rssMb > 500) {
    process.stderr.write(`3k-file peak RSS exceeded budget: ${rssMb} MB > 500 MB\n`);
    process.exit(1);
  }
}

runMatcherBenchmark();
await runRepoBenchmark();
