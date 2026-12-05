#!/usr/bin/env node
/**
 * Performance benchmark suite (P1.11, P5.10).
 * Verifies matcher throughput on 10 MB synthetic text against budget (< 1,500 ms).
 */
import { performance } from "node:perf_hooks";
import { compileMatcher, matchText, normalizeBrandSpec } from "../packages/core/dist/index.js";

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

// ~10 MB text
const repeatCount = Math.ceil((10 * 1024 * 1024) / Buffer.byteLength(chunk, "utf8"));
const bigText = chunk.repeat(repeatCount);
const sizeMb = (Buffer.byteLength(bigText, "utf8") / (1024 * 1024)).toFixed(2);

// Warmup
matchText(chunk.repeat(100), matcher);

const t0 = performance.now();
const matches = matchText(bigText, matcher);
const elapsedMs = performance.now() - t0;
const mbPerSec = (Number(sizeMb) / (elapsedMs / 1000)).toFixed(1);

process.stdout.write(
  `Matcher benchmark: ${sizeMb} MB, ${matches.length.toLocaleString()} matches in ${elapsedMs.toFixed(1)} ms (${mbPerSec} MB/s)\n`,
);

const BUDGET_MS = 1500;
if (elapsedMs > BUDGET_MS) {
  process.stderr.write(`Benchmark exceeded budget: ${elapsedMs.toFixed(1)} ms > ${BUDGET_MS} ms\n`);
  process.exit(1);
}
