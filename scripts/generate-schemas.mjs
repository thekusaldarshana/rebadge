#!/usr/bin/env node
/**
 * Generate static draft-2020-12 JSON Schema files from @rebadge/presets Zod v4 schemas (P3.01, P7.01).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { getJsonSchema } from "../packages/presets/dist/index.js";

const outDir = path.resolve("packages/presets/schemas");
await fs.mkdir(outDir, { recursive: true });

const keys = ["config", "decisions", "plan", "report", "advisory", "scorecard"];
for (const key of keys) {
  const schema = getJsonSchema(key);
  const target = path.join(outDir, `${key}.schema.json`);
  await fs.writeFile(target, `${JSON.stringify(schema, null, 2)}\n`, "utf8");
}

process.stdout.write(`Generated ${keys.length} JSON Schema files in packages/presets/schemas/\n`);
