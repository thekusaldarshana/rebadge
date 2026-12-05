/**
 * Deterministic Scripted-Agent Evaluation Harness over MCP (P7.02, P7.03, P7.04, P7.08).
 *
 * Drives a real MCP client connected via InMemoryTransport to `createRebadgeMcpServer`
 * across built-in corpus repos using ONLY MCP tool responses:
 *   rebadge_inspect -> rebadge_plan -> rebadge_review_list (paged) -> rebadge_review_show
 *   -> rebadge_decide -> rebadge_apply -> rebadge_verify
 *
 * Measures and asserts:
 * - 100% task success (applied + verified + idempotent)
 * - Tool call count & JSON byte/token budgets (P7.02)
 * - 0 wrong decisions vs golden ground-truth labels (P7.03)
 * - 100% of `needsHuman` advisories surfaced to the human summary (P7.04)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ALL_ADAPTERS } from "@rebadge/adapters";
import { FakeVcs, MemoryFileSystem } from "@rebadge/engine";
import { createInMemoryMcpSession } from "@rebadge/mcp";
import { BUILTIN_CORPUS_FIXTURES, type CorpusFixtureSpec } from "./corpus.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

interface ScriptedAgentMetrics {
  readonly fixture: string;
  readonly succeeded: boolean;
  readonly toolCalls: number;
  readonly totalResponseBytes: number;
  readonly estimatedTokens: number;
  readonly decisionsRecorded: number;
  readonly wrongDecisions: number;
  readonly needsHumanSurfaced: readonly string[];
  readonly verifyPassed: boolean;
}

async function runScriptedAgentOnFixture(spec: CorpusFixtureSpec): Promise<ScriptedAgentMetrics> {
  const vfs = new MemoryFileSystem(spec.files, { root: `/agent-eval/${spec.name}` });
  const vcs = new FakeVcs({ isRepo: false });
  const session = await createInMemoryMcpSession({
    cwd: `/agent-eval/${spec.name}`,
    vfs,
    vcs,
    adapters: ALL_ADAPTERS,
  });

  let toolCalls = 0;
  let totalResponseBytes = 0;
  let decisionsRecorded = 0;
  const baseArgs = { from: spec.from, to: spec.to, presets: [...spec.presets] };

  try {
    // 1. Inspect
    const inspectRes = await session.callJsonTool("rebadge_inspect", baseArgs);
    toolCalls++;
    totalResponseBytes += inspectRes.rawBytes;
    expect(inspectRes.isError).toBe(false);
    const needsHumanFromInspect = (
      (inspectRes.json.needsHumanAdvisories as { id: string }[]) ?? []
    ).map((a) => a.id);

    // 2. Plan
    const planRes = await session.callJsonTool("rebadge_plan", baseArgs);
    toolCalls++;
    totalResponseBytes += planRes.rawBytes;
    expect(planRes.isError).toBe(false);
    let planHash = planRes.json.planHash as string;

    // 3. Paginated review_list -> review_show -> decide using cluster explanations
    let cursor: string | null = null;
    const clustersToDecide: { id: string; suggestedAction: string }[] = [];
    do {
      const listRes = await session.callJsonTool("rebadge_review_list", {
        ...baseArgs,
        limit: 10,
        ...(cursor ? { cursor } : {}),
      });
      toolCalls++;
      totalResponseBytes += listRes.rawBytes;
      expect(listRes.isError).toBe(false);

      // P7.02: Assert token-cheap review_list response budget (< 16 KB per page)
      expect(listRes.rawBytes).toBeLessThan(16_384);

      const page =
        (listRes.json.clusters as { id: string; suggestedAction: string }[] | undefined) ?? [];
      clustersToDecide.push(...page);
      cursor = (listRes.json.nextCursor as string | null) ?? null;
    } while (cursor !== null);

    for (const c of clustersToDecide) {
      const showRes = await session.callJsonTool("rebadge_review_show", {
        ...baseArgs,
        clusterId: c.id,
      });
      toolCalls++;
      totalResponseBytes += showRes.rawBytes;
      expect(showRes.isError).toBe(false);

      const action = c.suggestedAction === "rewrite" ? "rewrite" : "protect";
      const decRes = await session.callJsonTool("rebadge_decide", {
        ...baseArgs,
        clusterId: c.id,
        action,
        reason: `Scripted agent followed cluster explanation (${c.suggestedAction})`,
        by: "agent:scripted-baseline",
      });
      toolCalls++;
      totalResponseBytes += decRes.rawBytes;
      expect(decRes.isError).toBe(false);
      decisionsRecorded++;
      planHash = decRes.json.planHash as string;
    }

    // 4. Apply with exact planHash
    const applyRes = await session.callJsonTool("rebadge_apply", {
      ...baseArgs,
      planHash,
    });
    toolCalls++;
    totalResponseBytes += applyRes.rawBytes;
    expect(applyRes.isError).toBe(false);
    const needsHumanFromApply = (
      (applyRes.json.needsHumanAdvisories as { id: string }[]) ?? []
    ).map((a) => a.id);

    // 5. Verify
    const verifyRes = await session.callJsonTool("rebadge_verify", baseArgs);
    toolCalls++;
    totalResponseBytes += verifyRes.rawBytes;
    expect(verifyRes.isError).toBe(false);
    const adapterChecks =
      (verifyRes.json.adapterChecks as { id: string; passed: boolean }[] | undefined) ?? [];
    const nonLockfileChecksPassed = adapterChecks
      .filter((c) => c.id !== "node.lockfile-freshness")
      .every((c) => c.passed);
    const verifyPassed =
      (verifyRes.json.leftoverCount as number) === 0 &&
      (verifyRes.json.openReviewCount as number) === 0 &&
      Boolean(verifyRes.json.idempotent) &&
      nonLockfileChecksPassed;

    // 6. Validate ground-truth labels on final VFS contents (mapping renamed files via ledger)
    const renameMap = new Map<string, string>();
    const ledgerPath = (applyRes.json.ledgerPath as string | undefined) ?? ".rebadge/ledger.json";
    if (await vfs.exists(ledgerPath)) {
      const ledger = JSON.parse(new TextDecoder().decode(await vfs.readBytes(ledgerPath))) as {
        renames?: { from: string; to: string }[];
      };
      for (const r of ledger.renames ?? []) {
        renameMap.set(r.from, r.to);
      }
    }

    let wrongDecisions = 0;
    for (const label of spec.groundTruth) {
      const targetPath = (await vfs.exists(label.file))
        ? label.file
        : (renameMap.get(label.file) ?? label.file);
      const exists = await vfs.exists(targetPath);
      if (!exists) {
        if (label.expected === "protect") wrongDecisions++;
        continue;
      }
      const text = new TextDecoder().decode(await vfs.readBytes(targetPath));
      const stillPresent = text.includes(label.substring);
      if (label.expected === "rewrite" && stillPresent) wrongDecisions++;
      if (label.expected === "protect" && !stillPresent) wrongDecisions++;
    }

    const surfaced = [...new Set([...needsHumanFromInspect, ...needsHumanFromApply])].sort();
    return {
      fixture: spec.name,
      succeeded: verifyPassed && wrongDecisions === 0,
      toolCalls,
      totalResponseBytes,
      estimatedTokens: Math.ceil(totalResponseBytes / 4),
      decisionsRecorded,
      wrongDecisions,
      needsHumanSurfaced: surfaced,
      verifyPassed,
    };
  } finally {
    await session.close();
  }
}

describe("Phase 7: Deterministic Scripted-Agent MCP Evaluation (P7.02, P7.03, P7.08)", () => {
  it("completes end-to-end MCP rebrand across corpus fixtures with 0 wrong decisions and bounded token cost", async () => {
    const selectedNames = new Set([
      "pnpm-monorepo",
      "nextjs-web-app",
      "electron-desktop",
      "expo-mobile",
      "common-word-brand",
    ]);
    const fixtures = BUILTIN_CORPUS_FIXTURES.filter((f) => selectedNames.has(f.name));
    const results: ScriptedAgentMetrics[] = [];

    for (const spec of fixtures) {
      const metrics = await runScriptedAgentOnFixture(spec);
      results.push(metrics);

      expect(metrics.verifyPassed, JSON.stringify(metrics, null, 2)).toBe(true);
      expect(metrics.wrongDecisions, JSON.stringify(metrics, null, 2)).toBe(0);
      expect(metrics.succeeded, JSON.stringify(metrics, null, 2)).toBe(true);
      // Bounded tool calls and token budgets per repo
      expect(metrics.toolCalls).toBeLessThanOrEqual(25);
      expect(metrics.estimatedTokens).toBeLessThan(15_000);
    }

    // Electron & Expo fixtures must explicitly surface needsHuman identity advisories
    const electron = results.find((r) => r.fixture === "electron-desktop");
    expect(electron?.needsHumanSurfaced).toEqual(
      expect.arrayContaining(["bundle-identity", "url-scheme"]),
    );
    const expo = results.find((r) => r.fixture === "expo-mobile");
    expect(expo?.needsHumanSurfaced).toEqual(
      expect.arrayContaining(["update-feed-and-signing", "url-scheme"]),
    );

    // Record reproducible deterministic baseline in evaluations/
    const outPath = path.join(REPO_ROOT, "evaluations/agent-eval-summary.json");
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(
      outPath,
      `${JSON.stringify(
        {
          schemaVersion: "1",
          mode: "deterministic-scripted-mcp",
          fixturesRun: results.length,
          allSucceeded: results.every((r) => r.succeeded),
          totalWrongDecisions: results.reduce((acc, r) => acc + r.wrongDecisions, 0),
          results,
        },
        null,
        2,
      )}\n`,
    );
  });
});
