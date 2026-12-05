/**
 * JSON Schema Contract v1 Compatibility Test Harness (P7.01).
 * Verifies every published schema under `packages/presets/schemas/*.schema.json`
 * matches `getJsonSchema()` identically and preserves required v1 contract fields.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getJsonSchema, type NamedSchemaKey } from "./schemas.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS_DIR = path.resolve(__dirname, "../schemas");

const PUBLISHED_SCHEMAS: readonly NamedSchemaKey[] = [
  "config",
  "decisions",
  "plan",
  "report",
  "advisory",
  "scorecard",
];

describe("JSON Contract v1 published schemas (P7.01)", () => {
  for (const name of PUBLISHED_SCHEMAS) {
    it(`matches published packages/presets/schemas/${name}.schema.json verbatim`, () => {
      const filePath = path.join(SCHEMAS_DIR, `${name}.schema.json`);
      expect(fs.existsSync(filePath)).toBe(true);
      const published = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
      const live = getJsonSchema(name);
      expect(live).toEqual(published);
    });
  }

  it("freezes required v1 envelope, advisory, plan, and scorecard fields", () => {
    const report = getJsonSchema("report") as {
      required?: string[];
      properties?: Record<string, unknown>;
    };
    expect(report.required).toEqual(
      expect.arrayContaining(["schemaVersion", "tool", "ok", "kind", "next", "warnings", "error"]),
    );

    const advisory = getJsonSchema("advisory") as {
      required?: string[];
      properties?: Record<string, unknown>;
    };
    expect(advisory.required).toEqual(
      expect.arrayContaining(["id", "severity", "needsHuman", "status", "remediation"]),
    );

    const plan = getJsonSchema("plan") as { required?: string[] };
    expect(plan.required).toEqual(
      expect.arrayContaining([
        "schemaVersion",
        "planHash",
        "inputs",
        "summary",
        "files",
        "renames",
        "review",
        "advisories",
        "regenerate",
      ]),
    );

    const scorecard = getJsonSchema("scorecard") as { required?: string[] };
    expect(scorecard.required).toEqual(
      expect.arrayContaining(["schemaVersion", "project", "invariants", "metrics", "oracle"]),
    );
  });
});
