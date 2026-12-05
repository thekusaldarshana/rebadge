/**
 * Multi-ecosystem corpus materializer, ground-truth accuracy evaluator, and scorecard runner
 * (P5.03, P5.05, P5.06, P5.07, plans/11-testing-and-conformance.md).
 */
import { ALL_ADAPTERS } from "@rebadge/adapters";
import { FakeVcs, MemoryFileSystem } from "@rebadge/engine";
import { runAllInvariants } from "./invariant-runner.js";
import type { InvariantResult } from "./invariants.js";

const PERMISSIVE_LICENSES = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC"]);

export function assertPermissiveLicense(license: string, entryName: string): void {
  if (!PERMISSIVE_LICENSES.has(license)) {
    throw new Error(
      `Corpus entry "${entryName}" uses non-permissive or unknown license "${license}". Allowed: ${[...PERMISSIVE_LICENSES].join(", ")}.`,
    );
  }
}

export interface GroundTruthLabel {
  readonly file: string;
  readonly substring: string;
  readonly expected: "rewrite" | "protect";
}

export interface CorpusFixtureSpec {
  readonly name: string;
  readonly license: string;
  readonly ecosystems: readonly string[];
  readonly from: string;
  readonly to: string;
  readonly presets: readonly string[];
  readonly files: Readonly<Record<string, string | Uint8Array>>;
  readonly groundTruth: readonly GroundTruthLabel[];
}

export interface CorpusRunReport {
  readonly name: string;
  readonly license: string;
  readonly ecosystems: readonly string[];
  readonly allInvariantsPassed: boolean;
  readonly invariants: readonly InvariantResult[];
  readonly occurrencesTotal: number;
  readonly reviewClusters: number;
  readonly reviewPer1k: number;
  readonly falseRewriteCount: number;
  readonly falseProtectCount: number;
  readonly falseRewriteRate: number;
  readonly falseProtectRate: number;
  readonly advisoriesCount: number;
  readonly durationMs: number;
}

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

/**
 * Built-in universal synthetic corpus covering 8 distinct ecosystems and brand shapes.
 */
export const BUILTIN_CORPUS_FIXTURES: readonly CorpusFixtureSpec[] = [
  {
    name: "pnpm-monorepo",
    license: "MIT",
    ecosystems: ["node-monorepo"],
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution", "node-monorepo"],
    files: {
      "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
      "package.json":
        JSON.stringify(
          {
            name: "@acme-cloud/root",
            private: true,
            author: "Acme Cloud Contributors",
            dependencies: { "@acme-cloud/core": "workspace:*" },
          },
          null,
          2,
        ) + "\n",
      "packages/core/package.json":
        JSON.stringify(
          { name: "@acme-cloud/core", bin: { "acme-cloud": "./dist/cli.js" } },
          null,
          2,
        ) + "\n",
      "packages/core/src/acme-cloud.ts":
        'export const BRAND = "Acme Cloud";\nexport const env = process.env.ACME_CLOUD_ENV;\n',
      "pnpm-lock.yaml":
        "lockfileVersion: '9.0'\nimporters:\n  packages/core:\n    name: '@acme-cloud/core'\n",
      LICENSE: "MIT License\nCopyright (c) 2025 Acme Cloud Contributors\n",
    },
    groundTruth: [
      { file: "package.json", substring: "@acme-cloud/root", expected: "rewrite" },
      { file: "package.json", substring: "Acme Cloud Contributors", expected: "protect" },
      { file: "LICENSE", substring: "Acme Cloud Contributors", expected: "protect" },
    ],
  },
  {
    name: "nextjs-web-app",
    license: "MIT",
    ecosystems: ["nextjs", "node-monorepo"],
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution", "node-monorepo"],
    files: {
      "package.json":
        JSON.stringify(
          { name: "acme-cloud-web", private: true, dependencies: { next: "15.0.0" } },
          null,
          2,
        ) + "\n",
      "app/layout.tsx":
        'export const metadata = { title: "Acme Cloud Dashboard" };\nexport const api = process.env.NEXT_PUBLIC_ACME_CLOUD_API;\n',
      "public/wordmark.svg": "<svg><text>Acme Cloud</text></svg>\n",
      "public/acme-cloud-favicon.png": PNG_HEADER,
      LICENSE: "MIT License\nCopyright (c) 2025 Acme Cloud Inc.\n",
    },
    groundTruth: [
      { file: "app/layout.tsx", substring: "Acme Cloud Dashboard", expected: "rewrite" },
      { file: "public/wordmark.svg", substring: "Acme Cloud", expected: "rewrite" },
      { file: "LICENSE", substring: "Acme Cloud Inc.", expected: "protect" },
    ],
  },
  {
    name: "vite-react-spa",
    license: "Apache-2.0",
    ecosystems: ["vite-react", "node-monorepo"],
    from: "Orbit Studio",
    to: "Lumen Deck",
    presets: ["oss-attribution", "node-monorepo"],
    files: {
      "package.json":
        JSON.stringify(
          { name: "orbit-studio", private: true, dependencies: { vite: "6.0.0" } },
          null,
          2,
        ) + "\n",
      "index.html": "<title>Orbit Studio</title>\n",
      "src/storage.ts":
        'export const KEY = "orbit_studio_prefs";\nexport const label = "Orbit Studio";\n',
      LICENSE: "Apache License 2.0\nCopyright 2025 Orbit Studio Team\n",
    },
    groundTruth: [
      { file: "index.html", substring: "Orbit Studio", expected: "rewrite" },
      { file: "src/storage.ts", substring: "Orbit Studio", expected: "rewrite" },
      { file: "LICENSE", substring: "Orbit Studio Team", expected: "protect" },
    ],
  },
  {
    name: "electron-desktop",
    license: "MIT",
    ecosystems: ["electron", "node-monorepo"],
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution", "node-monorepo", "electron"],
    files: {
      "package.json":
        JSON.stringify(
          { name: "acme-cloud-desktop", private: true, devDependencies: { electron: "^32.0.0" } },
          null,
          2,
        ) + "\n",
      "electron-builder.json":
        JSON.stringify(
          {
            appId: "com.acmecloud.desktop",
            productName: "Acme Cloud",
            protocols: [{ name: "Acme Cloud", schemes: ["acme-cloud"] }],
          },
          null,
          2,
        ) + "\n",
      "src/main/paths.ts": 'export const dir = "~/.acme-cloud";\n',
      LICENSE: "MIT License\nCopyright (c) 2025 Acme Cloud\n",
    },
    groundTruth: [
      { file: "electron-builder.json", substring: "Acme Cloud", expected: "rewrite" },
      { file: "LICENSE", substring: "Acme Cloud", expected: "protect" },
    ],
  },
  {
    name: "expo-mobile",
    license: "MIT",
    ecosystems: ["expo", "node-monorepo"],
    from: "Acme Cloud",
    to: "North Star",
    presets: ["oss-attribution", "node-monorepo", "expo"],
    files: {
      "app.json":
        JSON.stringify(
          {
            expo: {
              name: "Acme Cloud",
              slug: "acme-cloud",
              scheme: "acme-cloud",
              extra: { eas: { projectId: "acme-cloud-eas-999" } },
            },
          },
          null,
          2,
        ) + "\n",
      "ios/App/Info.plist": "<key>CFBundleDisplayName</key><string>Acme Cloud</string>\n",
      LICENSE: "MIT License\nCopyright (c) 2025 Acme Cloud\n",
    },
    groundTruth: [
      { file: "app.json", substring: '"name": "Acme Cloud"', expected: "rewrite" },
      { file: "app.json", substring: "acme-cloud-eas-999", expected: "protect" },
      { file: "LICENSE", substring: "Acme Cloud", expected: "protect" },
    ],
  },
  {
    name: "python-cli",
    license: "BSD-3-Clause",
    ecosystems: ["python"],
    from: "Quarry Tool",
    to: "Cairn Tool",
    presets: ["oss-attribution", "python"],
    files: {
      "pyproject.toml": '[project]\nname = "quarry-tool"\ndescription = "Quarry Tool CLI"\n',
      "src/quarry_tool/__init__.py": 'APP_NAME = "Quarry Tool"\nSLUG = "quarry_tool"\n',
      "tests/test_quarry_tool.py":
        "from quarry_tool import APP_NAME\nassert APP_NAME == 'Quarry Tool'\n",
      LICENSE: "BSD 3-Clause License\nCopyright (c) 2025 Quarry Tool Authors\n",
    },
    groundTruth: [
      { file: "pyproject.toml", substring: "quarry-tool", expected: "rewrite" },
      { file: "LICENSE", substring: "Quarry Tool Authors", expected: "protect" },
    ],
  },
  {
    name: "rust-cargo-cli",
    license: "Apache-2.0",
    ecosystems: ["rust"],
    from: "Anvil Core",
    to: "Forge Core",
    presets: ["oss-attribution", "cargo"],
    files: {
      "Cargo.toml": '[package]\nname = "anvil-core"\nversion = "0.1.0"\n',
      "Cargo.lock":
        '# This file is automatically @generated by Cargo.\n[[package]]\nname = "anvil-core"\n',
      "src/lib.rs":
        'pub const TITLE: &str = "Anvil Core";\npub fn anvil_core_version() -> &\'static str { "0.1.0" }\n',
      LICENSE: "Apache-2.0\nCopyright 2025 Anvil Core Maintainers\n",
    },
    groundTruth: [
      { file: "Cargo.toml", substring: "anvil-core", expected: "rewrite" },
      { file: "Cargo.lock", substring: "anvil-core", expected: "protect" },
      { file: "LICENSE", substring: "Anvil Core Maintainers", expected: "protect" },
    ],
  },
  {
    name: "common-word-brand",
    license: "MIT",
    ecosystems: ["node-monorepo"],
    from: "Beacon",
    to: "Lantern",
    presets: ["oss-attribution", "node-monorepo"],
    files: {
      "package.json": JSON.stringify({ name: "beacon", private: true }, null, 2) + "\n",
      "src/beacon.ts": 'export const TITLE = "Beacon";\nexport const other = "radiobeacon";\n',
      LICENSE: "MIT License\nCopyright (c) 2025 Beacon Authors\n",
    },
    groundTruth: [
      { file: "src/beacon.ts", substring: '"Beacon"', expected: "rewrite" },
      { file: "src/beacon.ts", substring: "radiobeacon", expected: "protect" },
      { file: "LICENSE", substring: "Beacon Authors", expected: "protect" },
    ],
  },
];

/**
 * Materialize and evaluate a single corpus fixture against all 16 universal invariants + ground truth.
 */
export async function runCorpusFixture(spec: CorpusFixtureSpec): Promise<CorpusRunReport> {
  assertPermissiveLicense(spec.license, spec.name);
  const start = performance.now();

  const vfs = new MemoryFileSystem({}, { root: `/corpus/${spec.name}` });
  const enc = new TextEncoder();
  for (const [relPath, content] of Object.entries(spec.files)) {
    await vfs.writeBytesAtomic(
      relPath,
      typeof content === "string" ? enc.encode(content) : content,
    );
  }
  const vcs = new FakeVcs({ isRepo: false });

  const run = await runAllInvariants({
    vfs,
    vcs,
    adapters: ALL_ADAPTERS,
    from: spec.from,
    to: spec.to,
    presets: spec.presets,
  });

  // Evaluate ground truth against `afterSnapshot`
  let falseRewriteCount = 0;
  let falseProtectCount = 0;
  let totalProtect = 0;
  let totalRewrite = 0;

  for (const gt of spec.groundTruth) {
    // Map renamed file path if needed
    let fileText = run.afterSnapshot.files.get(gt.file)?.text;
    if (fileText === undefined) {
      // Find renamed counterpart
      for (const r of run.planResult.plan.renames) {
        if (r.from === gt.file) {
          fileText = run.afterSnapshot.files.get(r.to)?.text;
          break;
        }
      }
    }
    const stillHasOld = fileText !== undefined && fileText.includes(gt.substring);
    if (gt.expected === "protect") {
      totalProtect++;
      if (!stillHasOld) falseRewriteCount++;
    } else {
      totalRewrite++;
      if (stillHasOld) falseProtectCount++;
    }
  }

  const occTotal = run.planResult.plan.summary.occurrencesTotal;
  const reviewClusters = run.planResult.plan.summary.reviewClusters;
  const reviewPer1k = occTotal > 0 ? Number(((reviewClusters / occTotal) * 1000).toFixed(2)) : 0;

  return {
    name: spec.name,
    license: spec.license,
    ecosystems: spec.ecosystems,
    allInvariantsPassed: run.allPassed,
    invariants: run.results,
    occurrencesTotal: occTotal,
    reviewClusters,
    reviewPer1k,
    falseRewriteCount,
    falseProtectCount,
    falseRewriteRate: totalProtect > 0 ? falseRewriteCount / totalProtect : 0,
    falseProtectRate: totalRewrite > 0 ? falseProtectCount / totalRewrite : 0,
    advisoriesCount: run.planResult.plan.advisories.length,
    durationMs: Math.round(performance.now() - start),
  };
}

/**
 * Render a human-readable Markdown summary scorecard for a set of corpus runs.
 */
export function renderCorpusMarkdownSummary(reports: readonly CorpusRunReport[]): string {
  const lines: string[] = [
    "# Rebadge Corpus Evaluation Summary",
    "",
    "| Fixture | License | Ecosystems | Invariants (I1–I16) | Occurrences | Open Review | False Rewrites | False Protects | Advisories | Time |",
    "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const r of reports) {
    const passed = r.invariants.filter((i) => i.passed).length;
    lines.push(
      `| ${r.name} | ${r.license} | ${r.ecosystems.join(", ")} | ${passed}/${r.invariants.length} (${r.allInvariantsPassed ? "PASS" : "FAIL"}) | ${r.occurrencesTotal} | ${r.reviewClusters} | ${r.falseRewriteCount} | ${r.falseProtectCount} | ${r.advisoriesCount} | ${r.durationMs}ms |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
