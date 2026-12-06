/**
 * Real temporary git-repository integration tests for Phase 6 Upstream Sync (P6.01–P6.08).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyPlan } from "./apply.js";
import { buildPlan } from "./plan.js";
import { SYNC_STATE_PATH, syncAbort, syncInit, syncRadar, syncRun, syncStatus } from "./sync.js";
import { GitVcs, NodeProcessPort } from "./vcs.js";
import { NodeFileSystem } from "./vfs.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const proc = new NodeProcessPort();
  const res = await proc.execFile("git", args, { cwd });
  if (res.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${res.stderr}`);
  }
  return res.stdout.trim();
}

async function initGitRepo(cwd: string): Promise<void> {
  await runGit(cwd, ["init", "-b", "main"]);
  await runGit(cwd, ["config", "user.name", "Rebadge Test"]);
  await runGit(cwd, ["config", "user.email", "test@rebadge.invalid"]);
}

const REBADGE_CONFIG = `{
  "version": 1,
  "from": { "name": "Acme Cloud" },
  "to": { "name": "North Star" },
  "presets": ["base", "oss-attribution"],
  "rules": [
    {
      "id": "allow-external-urls-rewrite",
      "when": {
        "surfaces": ["url-external", "domain", "runtime-state-path"]
      },
      "then": {
        "action": "rewrite"
      }
    }
  ]
}
`;

/**
 * Create a realistic upstream + fork pair of real temporary git repositories.
 */
async function setupUpstreamAndFork(): Promise<{
  readonly upstreamDir: string;
  readonly forkDir: string;
  readonly vfs: NodeFileSystem;
  readonly vcs: GitVcs;
}> {
  const upstreamDir = await makeTempDir("rebadge-upstream-");
  await initGitRepo(upstreamDir);

  await fs.writeFile(
    path.join(upstreamDir, "package.json"),
    `${JSON.stringify({ name: "acme-cloud", version: "1.0.0", description: "Acme Cloud app" }, null, 2)}\n`,
  );
  await fs.mkdir(path.join(upstreamDir, "src"), { recursive: true });
  await fs.writeFile(
    path.join(upstreamDir, "src/index.ts"),
    'export const APP_NAME = "Acme Cloud";\nexport function greet() {\n  return "Welcome to Acme Cloud";\n}\n',
  );
  await fs.writeFile(
    path.join(upstreamDir, "README.md"),
    "# Acme Cloud\n\nWelcome to Acme Cloud.\n",
  );
  await runGit(upstreamDir, ["add", "-A"]);
  await runGit(upstreamDir, ["commit", "-m", "feat: initial Acme Cloud release"]);

  // Clone into fork, add upstream remote, and apply initial rebrand
  const forkDir = await makeTempDir("rebadge-fork-");
  await runGit(forkDir, ["clone", "--origin", "upstream", upstreamDir, "."]);
  await runGit(forkDir, ["config", "user.name", "Fork Maintainer"]);
  await runGit(forkDir, ["config", "user.email", "fork@north-star.invalid"]);

  await fs.writeFile(path.join(forkDir, "rebadge.jsonc"), REBADGE_CONFIG);
  await fs.writeFile(path.join(forkDir, ".gitignore"), ".rebadge/\n");
  await fs.writeFile(
    path.join(forkDir, "src/fork-feature.ts"),
    'export const FORK_ONLY = "North Star custom module";\n',
  );

  const vfs = new NodeFileSystem(forkDir);
  const vcs = new GitVcs(forkDir);
  const planRes = await buildPlan({ vfs, vcs, useGit: false });
  await applyPlan(planRes.plan, { vfs, allowOpenReview: true, allowDirty: true });
  await runGit(forkDir, ["add", "-A"]);
  await runGit(forkDir, ["commit", "-m", "chore: initial North Star rebrand + fork module"]);

  return { upstreamDir, forkDir, vfs, vcs };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

describe("Phase 6: Upstream sync workflow (P6.01–P6.08)", () => {
  it("initializes sync state, recovers from git trailers after deleting sync-state.json, and replays multi-snapshot merges cleanly", async () => {
    const { upstreamDir, forkDir, vfs, vcs } = await setupUpstreamAndFork();

    // P6.02: syncInit
    const initState = await syncInit({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
    });
    expect(initState.lastUpstreamSha).toBeTruthy();
    expect(initState.lastSnapshotSha).toBeTruthy();
    expect(await vfs.exists(SYNC_STATE_PATH)).toBe(true);

    // P6.01: delete .rebadge/sync-state.json and verify pure git-trailer recovery
    await vfs.remove(SYNC_STATE_PATH);
    expect(await vfs.exists(SYNC_STATE_PATH)).toBe(false);
    const recoveredStatus = await syncStatus({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
    });
    expect(recoveredStatus.recoveredFromTrailers).toBe(true);
    expect(recoveredStatus.state.source).toBe("git-trailers");
    expect(recoveredStatus.state.lastUpstreamSha).toBe(initState.lastUpstreamSha);
    expect(recoveredStatus.commitsBehind).toHaveLength(0);

    // Upstream commit v2: adds a new module with external URL + runtime state path (P6.05 radar)
    await fs.writeFile(
      path.join(upstreamDir, "src/telemetry.ts"),
      [
        'export const TELEMETRY_URL = "https://api.acme-cloud.io/v2/events";',
        'export const STATE_DIR = "~/.acme-cloud/cache";',
        'export const AGENT = "acme-cloud-cli";',
      ].join("\n") + "\n",
    );
    await runGit(upstreamDir, ["add", "-A"]);
    await runGit(upstreamDir, ["commit", "-m", "feat: add telemetry module"]);
    await runGit(forkDir, ["fetch", "upstream"]);

    // Status sees 1 commit behind
    const statusBehind = await syncStatus({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
    });
    expect(statusBehind.commitsBehind).toHaveLength(1);
    expect(statusBehind.forcePushed).toBe(false);

    // P6.05: Radar surfaces the new file and high/medium priority external identifiers
    const radar = await syncRadar({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
    });
    expect(radar.newFiles).toContain("src/telemetry.ts");
    expect(radar.items.length).toBeGreaterThan(0);
    expect(radar.items.some((i) => i.priority === "high" || i.priority === "medium")).toBe(true);

    // P6.03 & P6.04: First syncRun merges cleanly without touching fork-only module
    const run1 = await syncRun({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
    });
    expect(run1.merged).toBe(true);
    expect(run1.cleanMerge).toBe(true);
    expect(run1.conflictFiles).toHaveLength(0);
    const mergedTelemetry = await fs.readFile(path.join(forkDir, "src/telemetry.ts"), "utf8");
    expect(mergedTelemetry).toContain("north-star");
    expect(mergedTelemetry).not.toContain("acme-cloud");
    // Fork-only module still intact
    expect(await vfs.exists("src/fork-feature.ts")).toBe(true);

    // Second upstream snapshot (v3): edits README.md (non-overlapping with fork)
    await fs.writeFile(
      path.join(upstreamDir, "README.md"),
      "# Acme Cloud\n\nWelcome to Acme Cloud.\n\n## Changelog\n- Added Acme Cloud telemetry.\n",
    );
    await runGit(upstreamDir, ["add", "-A"]);
    await runGit(upstreamDir, ["commit", "-m", "docs: add changelog"]);
    await runGit(forkDir, ["fetch", "upstream"]);

    const run2 = await syncRun({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
    });
    expect(run2.merged).toBe(true);
    expect(run2.cleanMerge).toBe(true);
    const readme = await fs.readFile(path.join(forkDir, "README.md"), "utf8");
    expect(readme).toContain("North Star telemetry");
    expect(readme).not.toContain("Acme Cloud");
  }, 30_000);

  it("classifies fork-overlap conflicts without auto-resolving and handles config-drift re-baseline + snapshot-only + abort", async () => {
    const { upstreamDir, forkDir, vfs, vcs } = await setupUpstreamAndFork();

    await syncInit({ cwd: forkDir, vfs, vcs, upstreamRef: "upstream/main" });

    // P6.07: Modify rebadge.jsonc to trigger configDrift
    const updatedConfig = REBADGE_CONFIG.replace(
      '"name": "North Star"',
      '"name": "North Star", "aliases": ["Polaris"]',
    );
    await fs.writeFile(path.join(forkDir, "rebadge.jsonc"), updatedConfig);
    await runGit(forkDir, ["add", "rebadge.jsonc"]);
    await runGit(forkDir, ["commit", "-m", "chore: update rebadge config"]);

    const driftStatus = await syncStatus({ cwd: forkDir, vfs, vcs, upstreamRef: "upstream/main" });
    expect(driftStatus.configDrift).toBe(true);

    // Upstream adds a non-conflicting file
    await fs.writeFile(
      path.join(upstreamDir, "src/notes.ts"),
      'export const NOTE = "Acme Cloud";\n',
    );
    await runGit(upstreamDir, ["add", "-A"]);
    await runGit(upstreamDir, ["commit", "-m", "feat: add notes"]);
    await runGit(forkDir, ["fetch", "upstream"]);

    // Run with --snapshot-only first: emits rebaselineSha + snapshotSha without merging
    const snapOnly = await syncRun({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
      snapshotOnly: true,
    });
    expect(snapOnly.rebaselineSha).toBeTruthy();
    expect(snapOnly.merged).toBe(false);
    expect(await vfs.exists("src/notes.ts")).toBe(false);

    // Now create an intentional overlapping edit on src/index.ts in BOTH fork and upstream (P6.06)
    await fs.writeFile(
      path.join(forkDir, "src/index.ts"),
      'export const APP_NAME = "North Star Enterprise";\nexport function greet() {\n  return "Fork custom greeting";\n}\n',
    );
    await runGit(forkDir, ["add", "src/index.ts"]);
    await runGit(forkDir, ["commit", "-m", "feat: customize greeting in fork"]);

    await fs.writeFile(
      path.join(upstreamDir, "src/index.ts"),
      'export const APP_NAME = "Acme Cloud Pro";\nexport function greet() {\n  return "Upstream v2 greeting for Acme Cloud";\n}\n',
    );
    await runGit(upstreamDir, ["add", "src/index.ts"]);
    await runGit(upstreamDir, ["commit", "-m", "feat: update upstream greeting"]);
    await runGit(forkDir, ["fetch", "upstream"]);

    const conflictRun = await syncRun({
      cwd: forkDir,
      vfs,
      vcs,
      upstreamRef: "upstream/main",
    });
    expect(conflictRun.cleanMerge).toBe(false);
    expect(conflictRun.conflictFiles).toContain("src/index.ts");
    expect(conflictRun.conflictHotspots[0]?.kind).toBe("fork-overlap");

    // Abort the git merge and test syncAbort cleanup
    await runGit(forkDir, ["merge", "--abort"]);
    const aborted = await syncAbort({
      cwd: forkDir,
      vfs,
      vcs,
      deleteSnapshotBranch: true,
    });
    expect(aborted.pruned).toBe(true);
    expect(aborted.branchDeleted).toBe(true);
  }, 30_000);
});
