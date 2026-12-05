/**
 * Seeded Adversarial Fixture Generators (P5.02, plans/11-testing-and-conformance.md).
 * Every generator is deterministic from a numeric seed and produces synthetic,
 * project-independent trees exercising tricky brand/FS/encoding edge cases.
 */
import { encodeWithOriginalFormat, MemoryFileSystem } from "@rebadge/engine";

/** Simple deterministic PRNG (Mulberry32). */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GeneratedFixture {
  readonly name: string;
  readonly seed: number;
  readonly from: string;
  readonly to: string;
  readonly presets: readonly string[];
  readonly vfs: MemoryFileSystem;
}

const ENCODER = new TextEncoder();

/** Substring brand stress: brand appears inside unrelated words (`Orbit` vs `orbital`, `exorbitant`, `suborbital`). */
export async function generateSubstringBrandFixture(seed = 42): Promise<GeneratedFixture> {
  const rng = createSeededRng(seed);
  const count = 3 + Math.floor(rng() * 3);
  const vfs = new MemoryFileSystem({}, { root: "/adversarial-substring" });

  const lines = [
    'export const APP = "Orbit";',
    'export const slug = "orbit";',
    'export const unrelated1 = "exorbitant";',
    'export const unrelated2 = "suborbital";',
    'export const unrelated3 = "orbitalVelocity";',
    'export const envKey = "ORBIT_PORT";',
  ];
  for (let i = 0; i < count; i++) {
    await vfs.writeBytesAtomic(
      `src/orbit-mod-${i}.ts`,
      ENCODER.encode(`${lines.join("\n")}\nexport const idx${i} = ${i};\n`),
    );
  }
  await vfs.writeBytesAtomic(
    "LICENSE",
    ENCODER.encode("MIT License\nCopyright (c) 2025 Orbit Authors\n"),
  );

  return {
    name: "adversarial-substring-brand",
    seed,
    from: "Orbit",
    to: "Helios",
    presets: ["oss-attribution"],
    vfs,
  };
}

/** Common English word brand (`Beacon` -> `Lantern`) testing word alignment and case fidelity. */
export async function generateCommonWordBrandFixture(seed = 101): Promise<GeneratedFixture> {
  const vfs = new MemoryFileSystem({}, { root: "/adversarial-common-word" });
  await vfs.writeBytesAtomic(
    "package.json",
    ENCODER.encode(
      JSON.stringify(
        { name: "beacon", version: "1.0.0", description: "Beacon workflow runner" },
        null,
        2,
      ) + "\n",
    ),
  );
  await vfs.writeBytesAtomic(
    "src/beaconClient.ts",
    ENCODER.encode(
      [
        "export class BeaconClient {",
        '  readonly name = "Beacon";',
        '  readonly id = "beacon-client";',
        '  readonly constant = "BEACON_TIMEOUT";',
        "}",
        "// Keep compound English word intact: radiobeacon",
        'export const untouched = "radiobeacon";',
        "",
      ].join("\n"),
    ),
  );
  return {
    name: "adversarial-common-word",
    seed,
    from: "Beacon",
    to: "Lantern",
    presets: ["oss-attribution", "node-monorepo"],
    vfs,
  };
}

/** Mixed encodings, BOM, CRLF, UTF-16LE, executable POSIX mode, and binary asset. */
export async function generateEncodingAndEolFixture(seed = 7): Promise<GeneratedFixture> {
  const vfs = new MemoryFileSystem({}, { root: "/adversarial-encoding" });
  await vfs.writeBytesAtomic(
    "src/windows-bom.ts",
    encodeWithOriginalFormat(
      'export const title = "Acme Cloud";\r\nexport const id = "acme-cloud";\r\n',
      "utf-8-bom",
      "crlf",
    ),
    0o644,
  );
  await vfs.writeBytesAtomic(
    "src/utf16.ts",
    encodeWithOriginalFormat('export const name = "Acme Cloud";\n', "utf-16le", "lf"),
    0o644,
  );
  await vfs.writeBytesAtomic(
    "bin/acme-cloud.sh",
    ENCODER.encode('#!/usr/bin/env bash\necho "Acme Cloud"\n'),
    0o755,
  );
  await vfs.writeBytesAtomic(
    "assets/acme-cloud-logo.png",
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]),
    0o644,
  );
  return {
    name: "adversarial-encoding-eol-mode",
    seed,
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution"],
    vfs,
  };
}

/** Case-only rename on a simulated case-insensitive filesystem (macOS/Windows). */
export async function generateCaseOnlyRenameFixture(seed = 19): Promise<GeneratedFixture> {
  const vfs = new MemoryFileSystem({}, { root: "/adversarial-case-only", caseSensitive: false });
  await vfs.writeBytesAtomic(
    "src/AcmeCloud.ts",
    ENCODER.encode('export const label = "AcmeCloud";\n'),
  );
  return {
    name: "adversarial-case-only-rename",
    seed,
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution"],
    vfs,
  };
}

/** Huge minified bundle and @generated source file must be skipped, never corrupted. */
export async function generateMinifiedAndGeneratedFixture(seed = 23): Promise<GeneratedFixture> {
  const vfs = new MemoryFileSystem({}, { root: "/adversarial-minified" });
  const bigMinified = `var a="Acme Cloud";${"x=1;".repeat(2500)}console.log(a);`;
  await vfs.writeBytesAtomic("vendor/bundle.min.js", ENCODER.encode(bigMinified));
  await vfs.writeBytesAtomic(
    "src/schema.gen.ts",
    ENCODER.encode('// @generated by compiler\nexport const brand = "Acme Cloud";\n'),
  );
  await vfs.writeBytesAtomic("src/main.ts", ENCODER.encode('export const title = "Acme Cloud";\n'));
  return {
    name: "adversarial-minified-generated",
    seed,
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution"],
    vfs,
  };
}

/** Deliberate colliding rename target (`acme-cloud.ts` -> `north-star.ts` when `north-star.ts` already exists). */
export async function generateCollidingRenameFixture(seed = 31): Promise<GeneratedFixture> {
  const vfs = new MemoryFileSystem({}, { root: "/adversarial-collision" });
  await vfs.writeBytesAtomic("src/acme-cloud.ts", ENCODER.encode("export const a = 1;\n"));
  await vfs.writeBytesAtomic("src/north-star.ts", ENCODER.encode("export const b = 2;\n"));
  return {
    name: "adversarial-colliding-rename",
    seed,
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution"],
    vfs,
  };
}

/** Hostile filenames: spaces, parentheses, brackets, unicode, leading dashes. */
export async function generateHostileFilenamesFixture(seed = 37): Promise<GeneratedFixture> {
  const vfs = new MemoryFileSystem({}, { root: "/adversarial-hostile-names" });
  await vfs.writeBytesAtomic(
    "docs/Acme Cloud (v2) [draft].md",
    ENCODER.encode("# Acme Cloud\nWelcome to Acme Cloud.\n"),
  );
  await vfs.writeBytesAtomic(
    "notes/café-acme-cloud.txt",
    ENCODER.encode("Acme Cloud café notes\n"),
  );
  await vfs.writeBytesAtomic(
    "scripts/-acme-cloud-helper.ts",
    ENCODER.encode('export const helper = "acme-cloud";\n'),
  );
  return {
    name: "adversarial-hostile-filenames",
    seed,
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution"],
    vfs,
  };
}
