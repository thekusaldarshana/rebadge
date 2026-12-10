import { describe, expect, it } from "vitest";
import {
  ADVISORY_CATALOG,
  DecisionsFileSchema,
  getJsonSchema,
  listBuiltinPresets,
  RebadgeConfigSchema,
  resolvePresets,
  type NamedSchemaKey,
} from "./index.js";

describe("@rebadge/presets", () => {
  it("validates RebadgeConfig and generates draft JSON Schemas for all named contracts", () => {
    const parsed = RebadgeConfigSchema.parse({
      version: 1,
      from: { name: "Acme Cloud" },
      to: { name: "Northstar" },
      presets: ["oss-attribution", "node-monorepo"],
    });
    expect(parsed.presets).toEqual(["oss-attribution", "node-monorepo"]);

    const keys: NamedSchemaKey[] = [
      "config",
      "decisions",
      "plan",
      "report",
      "advisory",
      "scorecard",
    ];
    for (const key of keys) {
      const schema = getJsonSchema(key);
      expect(schema).toBeTypeOf("object");
      expect(schema).toHaveProperty("type", "object");
    }
  });

  it("rejects unknown keys and empty protect entries via strict Zod schemas", () => {
    const bad = RebadgeConfigSchema.safeParse({
      version: 1,
      from: { name: "Acme" },
      to: { name: "Nova" },
      unknownKey: true,
    });
    expect(bad.success).toBe(false);

    const badProtect = RebadgeConfigSchema.safeParse({
      version: 1,
      from: { name: "Acme" },
      to: { name: "Nova" },
      protect: [{ reason: "missing selector" }],
    });
    expect(badProtect.success).toBe(false);

    const dec = DecisionsFileSchema.parse({ version: 1 });
    expect(dec.decisions).toEqual([]);
    expect(dec.acknowledgements).toEqual([]);
  });

  it("resolves built-in presets topologically with deterministic hashes and catches cycles/unknowns", () => {
    const builtins = listBuiltinPresets();
    expect(builtins.length).toBeGreaterThanOrEqual(8);

    const resolved = resolvePresets(["electron", "github-actions"]);
    expect(resolved.presetIds[0]).toBe("base");
    expect(resolved.presetIds).toContain("node-monorepo");
    expect(resolved.presetIds).toContain("electron");
    expect(resolved.presetHashes.base).toHaveLength(16);
    expect(resolved.surfaceCatalog.surfaces.length).toBeGreaterThanOrEqual(20);

    expect(() => resolvePresets(["does-not-exist"])).toThrow(/Unknown preset/);

    expect(() =>
      resolvePresets(
        ["a"],
        [
          { id: "a", description: "A", extends: ["b"] },
          { id: "b", description: "B", extends: ["a"] },
        ],
      ),
    ).toThrow(/Circular preset inheritance/);
  });

  it("marks identity advisories with needsHuman: true", () => {
    const humanIds = new Set(ADVISORY_CATALOG.filter((a) => a.needsHuman).map((a) => a.id));
    expect(humanIds.has("bundle-identity")).toBe(true);
    expect(humanIds.has("url-scheme")).toBe(true);
    expect(humanIds.has("update-feed-and-signing")).toBe(true);
    expect(humanIds.has("oauth-clients")).toBe(true);
    expect(humanIds.has("registry-name")).toBe(true);
  });

  it("protects historical .changeset/*.md notes as changelog without protecting .changeset/config.json", () => {
    const resolved = resolvePresets(["oss-attribution"]);
    const changelogRule = resolved.surfaceCatalog.rules.find((r) => r.surface === "changelog");
    expect(changelogRule).toBeDefined();
    expect(changelogRule?.pathGlobs).toContain(".changeset/*.md");
    expect(changelogRule?.pathGlobs).toContain("**/.changeset/*.md");
    expect(changelogRule?.pathGlobs).not.toContain(".changeset/**");
  });
});
