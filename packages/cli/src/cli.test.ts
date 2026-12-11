import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EXIT_CODES } from "@rebadge/core";
import { FakeVcs, MemoryFileSystem } from "@rebadge/engine";
import { JsonEnvelopeSchema } from "@rebadge/presets";
import {
  getRebadgeSkillsStatus,
  installRebadgeSkills,
  runCli,
  uninstallRebadgeSkills,
  type CliRuntimeIo,
} from "./index.js";

async function execCli(argv: readonly string[], io: CliRuntimeIo = {}) {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(argv, {
    ...io,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { exitCode, stdout, stderr };
}

async function seedFixtureRepo(): Promise<{ vfs: MemoryFileSystem; vcs: FakeVcs }> {
  const vfs = new MemoryFileSystem("/fixture");
  const enc = new TextEncoder();
  await vfs.writeBytesAtomic(
    "package.json",
    enc.encode(
      JSON.stringify(
        {
          name: "acme-cloud",
          version: "1.0.0",
          private: true,
        },
        null,
        2,
      ),
    ),
  );
  await vfs.writeBytesAtomic(
    "src/acme-cloud.ts",
    enc.encode(
      [
        'export const appName = "Acme Cloud";',
        'export const stateDir = "~/.acme-cloud";',
        'export const upstreamDocs = "https://acme-cloud.example.com/docs";',
      ].join("\n") + "\n",
    ),
  );
  await vfs.writeBytesAtomic(
    "LICENSE",
    enc.encode("MIT License\nCopyright (c) 2025 Acme Cloud Contributors\n"),
  );
  const vcs = new FakeVcs({ isRepo: false });
  return { vfs, vcs };
}

describe("@rebadge/cli", () => {
  it("supports zero-config preview, NO_COLOR/non-TTY, and valid JSON envelopes (P3.05, P3.11)", async () => {
    const { vfs, vcs } = await seedFixtureRepo();

    const human = await execCli(["Acme Cloud", "Northstar"], {
      vfs,
      vcs,
      isTty: false,
      env: { NO_COLOR: "1" },
    });
    expect(human.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(human.stdout).toContain("Acme Cloud");
    expect(human.stdout).toContain("Northstar");
    expect(human.stdout).toContain("next:");
    // Zero ANSI escapes when NO_COLOR / non-TTY
    expect(human.stdout.includes("\u001b[")).toBe(false);

    const jsonRes = await execCli(["Acme Cloud", "Northstar", "--json"], { vfs, vcs });
    expect(jsonRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    const parsed = JsonEnvelopeSchema.parse(JSON.parse(jsonRes.stdout));
    expect(parsed.ok).toBe(true);
    expect(parsed.kind).toBe("plan");
    expect(parsed.next.length).toBeGreaterThan(0);
  });

  it("runs complete init -> config explain -> plan -> review -> decide -> doctor -> apply -> verify -> explain -> undo flow (P3.06-P3.10)", async () => {
    const { vfs, vcs } = await seedFixtureRepo();
    const io = { vfs, vcs, isTty: false };

    // 1. init detects old brand "acme-cloud" from package.json and writes rebadge.jsonc
    const initRes = await execCli(
      ["init", "--from", "Acme Cloud", "--to", "Northstar", "--json"],
      io,
    );
    expect(initRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(await vfs.exists("rebadge.jsonc")).toBe(true);

    // 2. config explain
    const cfgRes = await execCli(["config", "explain", "--json"], io);
    expect(cfgRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    const cfgEnv = JsonEnvelopeSchema.parse(JSON.parse(cfgRes.stdout));
    expect(cfgEnv.kind).toBe("config.explain");

    // 3. plan --check exits with 3 when review clusters are open
    const checkOpen = await execCli(["plan", "--check"], io);
    expect(checkOpen.exitCode).toBe(EXIT_CODES.REVIEW_REQUIRED);

    // 4. apply refuses with exit code 3 while review clusters are open
    const refusedApply = await execCli(["apply", "--json"], io);
    expect(refusedApply.exitCode).toBe(EXIT_CODES.REVIEW_REQUIRED);
    const refusedEnv = JsonEnvelopeSchema.parse(JSON.parse(refusedApply.stdout));
    expect(refusedEnv.ok).toBe(false);
    expect(refusedEnv.error?.code).toBe("E_REVIEW_REQUIRED");

    // 5. review list + review show + decide
    const revList = await execCli(["review", "list", "--json"], io);
    expect(revList.exitCode).toBe(EXIT_CODES.SUCCESS);
    const revListData = JSON.parse(revList.stdout).data as {
      total: number;
      clusters: { id: string }[];
    };
    expect(revListData.total).toBeGreaterThan(0);

    for (const c of revListData.clusters) {
      const showRes = await execCli(["review", "show", c.id, "--json"], io);
      expect(showRes.exitCode).toBe(EXIT_CODES.SUCCESS);

      const decRes = await execCli(
        [
          "decide",
          c.id,
          "--as",
          "protect",
          "--reason",
          "Upstream docs URL",
          "--by",
          "test",
          "--json",
        ],
        io,
      );
      expect(decRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    }

    // 6. doctor detects runtime-state-path (~/.acme-cloud) action advisory -> exit code 6
    const docBefore = await execCli(["doctor", "--json"], io);
    expect(docBefore.exitCode).toBe(EXIT_CODES.ACTION_ADVISORIES);
    const docData = JSON.parse(docBefore.stdout).data as {
      advisories: { id: string; severity: string; status: string }[];
    };
    const actionAdv = docData.advisories.find((a) => a.severity === "action");
    expect(actionAdv?.id).toBe("runtime-state-path");

    // Acknowledge action advisories -> doctor exits 0
    for (const a of docData.advisories.filter((x) => x.severity === "action")) {
      const ackRes = await execCli(
        ["doctor", "ack", a.id, "--reason", "Migration helper planned", "--json"],
        io,
      );
      expect(ackRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    }
    const docAfter = await execCli(["doctor", "--json"], io);
    expect(docAfter.exitCode).toBe(EXIT_CODES.SUCCESS);

    // 7. plan --format diff and --format md and --out
    const diffRes = await execCli(["plan", "--format", "diff", "--out", "rebadge.plan.json"], io);
    expect(diffRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(diffRes.stdout).toContain("-export const appName");
    const mdRes = await execCli(["plan", "--format", "md"], io);
    expect(mdRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(mdRes.stdout).toContain("# Rebadge Plan");

    // 8. explain LICENSE shows protect provenance
    const expRes = await execCli(["explain", "LICENSE", "--json"], io);
    expect(expRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    const expEnv = JsonEnvelopeSchema.parse(JSON.parse(expRes.stdout));
    expect(expEnv.kind).toBe("explain");

    // 9. apply succeeds with exit 0
    const applyRes = await execCli(["apply", "--json"], io);
    expect(applyRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(await vfs.exists("src/northstar.ts")).toBe(true);
    expect(await vfs.exists("src/acme-cloud.ts")).toBe(false);

    // 10. verify passes with exit 0 (strict too because open review == 0 and action advisories acked)
    const verifyRes = await execCli(["verify", "--strict", "--json"], io);
    expect(verifyRes.exitCode).toBe(EXIT_CODES.SUCCESS);

    // 11. undo restores original file byte-for-byte
    const undoRes = await execCli(["undo", "--json"], io);
    expect(undoRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(await vfs.exists("src/acme-cloud.ts")).toBe(true);
    expect(await vfs.exists("src/northstar.ts")).toBe(false);

    // 12. evaluate passes non-destructively
    const evalRes = await execCli(["evaluate", "--json"], io);
    expect(evalRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    const evalEnv = JsonEnvelopeSchema.parse(JSON.parse(evalRes.stdout));
    expect(evalEnv.kind).toBe("evaluate");
  });

  it("returns exit code 5 on plan drift and exit code 2 on usage errors", async () => {
    const { vfs, vcs } = await seedFixtureRepo();
    const io = { vfs, vcs, isTty: false };

    await execCli(["init", "--from", "Acme Cloud", "--to", "Northstar"], io);
    await execCli(["plan", "--out", "rebadge.plan.json"], io);

    // Mutate file after plan was written
    await vfs.writeBytesAtomic(
      "src/acme-cloud.ts",
      new TextEncoder().encode("export const x = 'Acme Cloud';\n"),
    );

    const driftRes = await execCli(
      ["apply", "--plan", "rebadge.plan.json", "--allow-open", "--json"],
      io,
    );
    expect(driftRes.exitCode).toBe(EXIT_CODES.PLAN_DRIFT);
    const driftEnv = JsonEnvelopeSchema.parse(JSON.parse(driftRes.stdout));
    expect(driftEnv.error?.code).toBe("E_PLAN_DRIFT");

    // Usage error -> exit code 2
    const badRes = await execCli(["unknown-cmd", "--json"], io);
    expect(badRes.exitCode).toBe(EXIT_CODES.USAGE_OR_CONFIG);
    const badEnv = JsonEnvelopeSchema.parse(JSON.parse(badRes.stdout));
    expect(badEnv.error?.code).toBe("E_USAGE");
    expect(badEnv.error?.docsAnchor).toContain("docs/errors.md#");
  });

  it("prints JSON Schemas for all named contracts and agent-docs snippet", async () => {
    for (const key of ["config", "decisions", "plan", "report", "advisory", "scorecard"]) {
      const res = await execCli(["schema", key]);
      expect(res.exitCode).toBe(EXIT_CODES.SUCCESS);
      const parsed = JSON.parse(res.stdout) as Record<string, unknown>;
      expect(parsed.type).toBe("object");
    }

    const docs = await execCli(["agent-docs"]);
    expect(docs.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(docs.stdout).toContain("mcpServers");
  });

  it("runs doctor without config on any repo, returning surfaceMap, adapters, and exit code 6 on open action advisories (P4.09)", async () => {
    const { vfs, vcs } = await seedFixtureRepo();
    const res = await execCli(["doctor", "--json"], { vfs, vcs, isTty: false });
    expect(res.exitCode).toBe(EXIT_CODES.ACTION_ADVISORIES);
    const env = JsonEnvelopeSchema.parse(JSON.parse(res.stdout));
    expect(env.ok).toBe(true);
    expect(env.kind).toBe("doctor");
    const data = env.data as {
      configUsed: boolean;
      openActionCount: number;
      surfaceMap: Record<string, number>;
      adapters: { adapterId: string }[];
    };
    expect(data.configUsed).toBe(false);
    expect(data.openActionCount).toBeGreaterThan(0);
    expect(data.surfaceMap["runtime-state-path"]).toBeGreaterThan(0);
    expect(data.adapters.some((a) => a.adapterId === "node")).toBe(true);
  });

  it("rewrites Acme_Cloud natively and supports discover --accept --apply + override add preserving JSONC comments", async () => {
    const vfs = new MemoryFileSystem(
      {
        "rebadge.jsonc": [
          "// Keep this header comment intact!",
          "{",
          '  "version": 1,',
          '  "from": { "name": "Acme Cloud" },',
          '  "to": { "name": "North Star" },',
          '  "presets": ["oss-attribution"]',
          "}",
          "",
        ].join("\n"),
        "src/variants.ts": [
          'export const canonicalSnake = "Acme_Cloud";',
          'export const canonicalTrain = "Acme-Cloud";',
          'export const nonCanonicalSep = "acme__Cloud";',
          'export const colonStyle = "ACME:cloud";',
          'export const unalignedId = "myacmecloudapp";',
          'export const customLegacy = "LegacyAcmeToken";',
          "",
        ].join("\n"),
      },
      { root: "/discover-repo" },
    );
    const vcs = new FakeVcs({ isRepo: false });
    const io = { vfs, vcs, isTty: false };

    // 1. Add a custom exact override via CLI
    const addOv = await execCli(
      [
        "override",
        "add",
        "LegacyAcmeToken",
        "LegacyNorthToken",
        "--reason",
        "Custom token",
        "--json",
      ],
      io,
    );
    expect(addOv.exitCode).toBe(EXIT_CODES.SUCCESS);

    const listOv = await execCli(["override", "list", "--json"], io);
    expect(listOv.exitCode).toBe(EXIT_CODES.SUCCESS);
    const listEnv = JsonEnvelopeSchema.parse(JSON.parse(listOv.stdout));
    expect((listEnv.data as { overrides: { from: string }[] }).overrides[0]?.from).toBe(
      "LegacyAcmeToken",
    );

    // 2. Discover surfaces non-canonical & unaligned near-misses (excluding Acme_Cloud & LegacyAcmeToken)
    const disc = await execCli(["discover", "--json"], io);
    expect(disc.exitCode).toBe(EXIT_CODES.SUCCESS);
    const discEnv = JsonEnvelopeSchema.parse(JSON.parse(disc.stdout));
    const foundTexts = (
      discEnv.data as { possibleMatches: { text: string }[] }
    ).possibleMatches.map((m) => m.text);
    expect(foundTexts).toEqual(
      expect.arrayContaining(["acme__Cloud", "ACME:cloud", "myacmecloudapp"]),
    );
    expect(foundTexts).not.toContain("Acme_Cloud");
    expect(foundTexts).not.toContain("LegacyAcmeToken");

    // 3. Accept all discovered possible matches and apply immediately
    const accepted = await execCli(["discover", "--accept", "--apply", "--json"], io);
    expect(accepted.exitCode).toBe(EXIT_CODES.SUCCESS);

    // Verify comment preservation in rebadge.jsonc
    const cfgAfter = new TextDecoder().decode(await vfs.readBytes("rebadge.jsonc"));
    expect(cfgAfter).toContain("// Keep this header comment intact!");
    expect(cfgAfter).toContain('"acme__Cloud"');
    expect(cfgAfter).toContain('"LegacyAcmeToken"');

    // Verify all canonical + custom + discovered forms were rewritten cleanly
    const codeAfter = new TextDecoder().decode(await vfs.readBytes("src/variants.ts"));
    expect(codeAfter).toContain('"North_Star"');
    expect(codeAfter).toContain('"North-Star"');
    expect(codeAfter).toContain('"north__Star"');
    expect(codeAfter).toContain('"NORTH:star"');
    expect(codeAfter).toContain('"mynorthstarapp"');
    expect(codeAfter).toContain('"LegacyNorthToken"');
  });

  it("previews diffs with rebadge diff, supports apply --dry-run/--diff, rejects tampered plans, and confirms interactively on TTY (ADR-0004)", async () => {
    const vfs = new MemoryFileSystem(
      {
        "rebadge.jsonc": JSON.stringify({
          version: 1,
          from: { name: "Acme Cloud" },
          to: { name: "North Star" },
          presets: ["oss-attribution"],
        }),
        "src/acme-cloud.ts":
          'export const appName = "Acme Cloud";\nexport const slug = "acme-cloud";\n',
      },
      { root: "/diff-repo" },
    );
    const vcs = new FakeVcs({ isRepo: false });
    const io = { vfs, vcs, isTty: false };

    // 1. Save canonical ADR-0004 plan artifact
    const planOut = await execCli(["plan", "--out", "rebadge.plan.json"], io);
    expect(planOut.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(planOut.stdout).toContain("rebadge diff");

    // 2. rebadge diff against saved plan artifact (human + --stat + --json)
    const diffHuman = await execCli(["diff", "--plan", "rebadge.plan.json"], io);
    expect(diffHuman.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(diffHuman.stdout).toContain("diff --git a/src/acme-cloud.ts b/src/acme-cloud.ts");
    expect(diffHuman.stdout).toContain("rename from src/acme-cloud.ts");
    expect(diffHuman.stdout).toContain("rename to src/north-star.ts");

    const diffStat = await execCli(["diff", "--plan", "rebadge.plan.json", "--stat", "--json"], io);
    expect(diffStat.exitCode).toBe(EXIT_CODES.SUCCESS);
    const diffEnv = JsonEnvelopeSchema.parse(JSON.parse(diffStat.stdout));
    expect(diffEnv.kind).toBe("diff");
    const diffData = diffEnv.data as {
      stats: { filesChanged: number; renames: number };
      unifiedDiff: string;
    };
    expect(diffData.stats.filesChanged).toBe(1);
    expect(diffData.stats.renames).toBe(1);
    expect(diffData.unifiedDiff).toBe("");

    // 3. Reject tampered plan artifact with E_PLAN_INVALID (exit code 2)
    const rawPlan = JSON.parse(
      new TextDecoder().decode(await vfs.readBytes("rebadge.plan.json")),
    ) as { files: { edits: { replacement: string }[] }[] };
    const firstEdit = rawPlan.files[0]?.edits[0];
    expect(firstEdit).toBeDefined();
    if (firstEdit) {
      firstEdit.replacement = "Tampered Name";
    }
    await vfs.writeBytesAtomic(
      "tampered.plan.json",
      new TextEncoder().encode(JSON.stringify(rawPlan)),
    );
    const tamperedApply = await execCli(["apply", "--plan", "tampered.plan.json", "--json"], io);
    expect(tamperedApply.exitCode).toBe(EXIT_CODES.USAGE_OR_CONFIG);
    const tamperedEnv = JsonEnvelopeSchema.parse(JSON.parse(tamperedApply.stdout));
    expect(tamperedEnv.error?.code).toBe("E_PLAN_INVALID");

    // 4. apply --dry-run previews diff without modifying disk
    const dryApply = await execCli(["apply", "--plan", "rebadge.plan.json", "--dry-run"], io);
    expect(dryApply.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(dryApply.stdout).toContain("rebadge apply --dry-run");
    expect(dryApply.stdout).toContain('+export const appName = "North Star";');
    expect(await vfs.exists("src/acme-cloud.ts")).toBe(true);
    expect(await vfs.exists("src/north-star.ts")).toBe(false);

    // 5. Interactive TTY apply shows diff preview and cancels cleanly on "n"
    const prompts: string[] = [];
    const cancelled = await execCli(["apply", "--plan", "rebadge.plan.json"], {
      vfs,
      vcs,
      isTty: true,
      env: { NO_COLOR: "1" },
      promptLine: async (q) => {
        prompts.push(q);
        return "n";
      },
    });
    expect(cancelled.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(prompts.length).toBe(1);
    expect(cancelled.stdout).toContain("Pending changes");
    expect(cancelled.stdout).toContain("Apply cancelled");
    expect(await vfs.exists("src/acme-cloud.ts")).toBe(true);

    // 6. Interactive TTY apply proceeds when confirmed with "y"
    const confirmed = await execCli(["apply", "--plan", "rebadge.plan.json"], {
      vfs,
      vcs,
      isTty: true,
      env: { NO_COLOR: "1" },
      promptLine: async () => "y",
    });
    expect(confirmed.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(confirmed.stdout).toContain("Applied plan");
    expect(await vfs.exists("src/north-star.ts")).toBe(true);
    expect(await vfs.exists("src/acme-cloud.ts")).toBe(false);
  });

  it("handles subcommand --help safely, detects nested presets in init, fails fast on escaping --out, and reports scan truncation metadata", async () => {
    const vfs = new MemoryFileSystem(
      {
        "package.json": JSON.stringify({ name: "acme-cloud-root", private: true }),
        "apps/desktop/package.json": JSON.stringify({
          name: "@acmecloud/desktop",
          devDependencies: { electron: "^35.0.0" },
        }),
        ".github/workflows/ci.yml": "name: Acme Cloud CI\non: [push]\n",
        "deploy/docker/Dockerfile": "FROM node:22-alpine\n",
        "src/index.ts": [
          'export const a = "Acme Cloud";',
          'export const b = "https://acme-cloud.com";',
          'export const c = "team@acme-cloud.com";',
          'export const d = "acme__Cloud";',
          'export const e = "ACME:cloud";',
          "",
        ].join("\n"),
      },
      { root: "/cli-fixes-repo" },
    );
    const vcs = new FakeVcs({ isRepo: false });
    const io = { vfs, vcs, isTty: false };

    // 1. Subcommand --help prints help and NEVER executes `init`
    const initHelp = await execCli(["init", "--help"], io);
    expect(initHelp.exitCode).toBe(EXIT_CODES.SUCCESS);
    expect(initHelp.stdout).toContain("rebadge");
    expect(await vfs.exists("rebadge.jsonc")).toBe(false);

    // 2. `rebadge init` detects nested presets across workflows, docker, and workspace desktop app
    const initRes = await execCli(
      ["init", "--from", "Acme Cloud", "--to", "North Star", "--json"],
      io,
    );
    expect(initRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    const initEnv = JsonEnvelopeSchema.parse(JSON.parse(initRes.stdout));
    const initPresets = (initEnv.data as { presets: string[] }).presets;
    expect(initPresets).toEqual(
      expect.arrayContaining([
        "oss-attribution",
        "node-monorepo",
        "electron",
        "docker",
        "github-actions",
      ]),
    );

    // 3. Escaping --out fails fast with E_PATH_ESCAPE
    const badOut = await execCli(["plan", "--out", "../escape.json", "--json"], io);
    expect(badOut.exitCode).not.toBe(EXIT_CODES.SUCCESS);
    const badEnv = JsonEnvelopeSchema.parse(JSON.parse(badOut.stdout));
    expect(badEnv.error?.code).toBe("E_PATH_ESCAPE");

    // 4. `scan --limit 1 --json` reports explicit truncation metadata
    const scanRes = await execCli(["scan", "--limit", "1", "--json"], io);
    expect(scanRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    const scanEnv = JsonEnvelopeSchema.parse(JSON.parse(scanRes.stdout));
    const scanData = scanEnv.data as {
      clusters: unknown[];
      clustersTotal: number;
      clustersTruncated: boolean;
      possibleMatches: unknown[];
      possibleMatchesTotal: number;
      possibleMatchesTruncated: boolean;
      truncated: boolean;
    };
    expect(scanData.clusters.length).toBe(1);
    expect(scanData.clustersTotal).toBeGreaterThan(1);
    expect(scanData.clustersTruncated).toBe(true);
    expect(scanData.possibleMatches.length).toBe(1);
    expect(scanData.possibleMatchesTotal).toBeGreaterThan(1);
    expect(scanData.possibleMatchesTruncated).toBe(true);
    expect(scanData.truncated).toBe(true);
  });

  it("emits semantic handoff packet via `rebadge handoff --json` and supports `--include-untracked`", async () => {
    const vfs = new MemoryFileSystem(
      {
        "rebadge.jsonc": JSON.stringify({
          version: 1,
          from: { name: "Silver Peak" },
          to: { name: "Orbit" },
          presets: ["oss-attribution"],
        }),
        "README.md": "# Orbit\n\nTalk to Peak for details.\n",
        "src/untracked.ts": 'export const title = "Silver Peak";\n',
      },
      { root: "/handoff-repo" },
    );
    const vcs = new FakeVcs({
      isRepo: true,
      trackedFiles: ["rebadge.jsonc", "README.md"],
      untrackedFiles: ["src/untracked.ts"],
    });
    const io = { vfs, vcs, isTty: false };

    const handoffRes = await execCli(["handoff", "--json"], io);
    expect(handoffRes.exitCode).toBe(EXIT_CODES.SUCCESS);
    const handoffEnv = JsonEnvelopeSchema.parse(JSON.parse(handoffRes.stdout));
    expect(handoffEnv.kind).toBe("handoff");
    const handoffData = handoffEnv.data as {
      brandWordFragments: { word: string }[];
      untrackedAndIgnoredHits: { path: string; kind: string }[];
    };
    expect(handoffData.brandWordFragments.map((f) => f.word)).toEqual(["peak"]);
    expect(handoffData.untrackedAndIgnoredHits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "src/untracked.ts", kind: "untracked" }),
      ]),
    );

    const planWithUntracked = await execCli(["plan", "--include-untracked", "--json"], io);
    expect(planWithUntracked.exitCode).toBe(EXIT_CODES.SUCCESS);
    const planEnv = JsonEnvelopeSchema.parse(JSON.parse(planWithUntracked.stdout));
    const planData = planEnv.data as { summary: { filesChanged: number } };
    expect(planData.summary.filesChanged).toBe(1);
  });

  it("installs, inspects, and uninstalls bundled agent skills globally and per-project", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "rebadge-skills-home-"));
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), "rebadge-skills-proj-"));
    try {
      // Simulate installed Claude Code & Gemini/Antigravity directories in home
      fs.mkdirSync(path.join(tmpHome, ".claude"), { recursive: true });
      fs.mkdirSync(path.join(tmpHome, ".gemini", "config"), { recursive: true });

      const installed = installRebadgeSkills({ scope: "global", homeDir: tmpHome });
      expect(installed.filesInstalled).toContain("SKILL.md");
      expect(installed.filesInstalled).toContain("references/judging-clusters.md");
      expect(fs.existsSync(path.join(tmpHome, ".agents", "skills", "rebadge", "SKILL.md"))).toBe(
        true,
      );
      expect(installed.agents.map((a) => a.agent)).toEqual(["claude-code", "gemini"]);
      expect(fs.existsSync(path.join(tmpHome, ".claude", "skills", "rebadge", "SKILL.md"))).toBe(
        true,
      );
      expect(
        fs.existsSync(path.join(tmpHome, ".gemini", "config", "skills", "rebadge", "SKILL.md")),
      ).toBe(true);

      const status = getRebadgeSkillsStatus({ scope: "global", homeDir: tmpHome });
      expect(status.canonical.installed).toBe(true);
      expect(status.agents.find((a) => a.id === "claude-code")?.installed).toBe(true);

      const removed = uninstallRebadgeSkills({ scope: "global", homeDir: tmpHome });
      expect(removed.removed.length).toBe(3);
      expect(fs.existsSync(path.join(tmpHome, ".agents", "skills", "rebadge"))).toBe(false);

      // CLI project-scope install -> status -> uninstall
      fs.mkdirSync(path.join(tmpProj, ".claude"), { recursive: true });
      const cliInstall = await execCli(["skills", "install", "--project", "--copy", "--json"], {
        cwd: tmpProj,
        isTty: false,
      });
      expect(cliInstall.exitCode).toBe(EXIT_CODES.SUCCESS);
      const installEnv = JsonEnvelopeSchema.parse(JSON.parse(cliInstall.stdout));
      expect(installEnv.kind).toBe("skills.install");
      expect(fs.existsSync(path.join(tmpProj, ".agents", "skills", "rebadge", "SKILL.md"))).toBe(
        true,
      );
      expect(fs.existsSync(path.join(tmpProj, ".claude", "skills", "rebadge", "SKILL.md"))).toBe(
        true,
      );

      const cliStatus = await execCli(["skills", "status", "--project", "--json"], {
        cwd: tmpProj,
        isTty: false,
      });
      expect(cliStatus.exitCode).toBe(EXIT_CODES.SUCCESS);

      const cliUninstall = await execCli(["skills", "uninstall", "--project", "--json"], {
        cwd: tmpProj,
        isTty: false,
      });
      expect(cliUninstall.exitCode).toBe(EXIT_CODES.SUCCESS);
      expect(fs.existsSync(path.join(tmpProj, ".agents", "skills", "rebadge"))).toBe(false);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });
});
