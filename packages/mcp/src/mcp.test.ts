/**
 * MCP Conformance & Agent Guardrail Tests over InMemoryTransport (P7.04, P7.05, P7.07).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { FakeVcs, MemoryFileSystem } from "@rebadge/engine";
import { createRebadgeMcpServer } from "./server.js";

interface ToolJsonResult {
  readonly isError: boolean;
  readonly json: Record<string, unknown>;
}

async function callJsonTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolJsonResult> {
  const res = await client.callTool({ name, arguments: args });
  const content = Array.isArray(res.content) ? res.content : [];
  const firstText = content.find((c): c is { type: "text"; text: string } => c.type === "text");
  const json = firstText ? (JSON.parse(firstText.text) as Record<string, unknown>) : {};
  return { isError: Boolean(res.isError), json };
}

async function createTestHarness() {
  const vfs = new MemoryFileSystem(
    {
      "package.json": JSON.stringify(
        {
          name: "acme-cloud",
          version: "1.0.0",
          homepage: "https://acme-cloud.example.com",
        },
        null,
        2,
      ),
      "electron-builder.json": JSON.stringify(
        {
          appId: "com.acme-cloud.desktop",
          productName: "Acme Cloud",
          protocols: { name: "Acme Cloud", schemes: ["acme-cloud"] },
        },
        null,
        2,
      ),
      "src/app.ts": [
        'export const APP_TITLE = "Acme Cloud";',
        'export const DOCS_URL = "https://docs.acme-cloud.example.com/start";',
        'export const STATE_DIR = "~/.acme-cloud";',
      ].join("\n"),
      LICENSE: "MIT License\nCopyright (c) 2025 Acme Cloud Contributors\n",
    },
    { root: "/mcp-repo" },
  );
  const vcs = new FakeVcs({ isRepo: false });
  const server = createRebadgeMcpServer({ cwd: "/mcp-repo", vfs, vcs });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "rebadge-test-client", version: "0.1.0" });
  await client.connect(clientTransport);
  return { client, server, vfs, vcs };
}

describe("@rebadge/mcp conformance & guardrails (P7.04, P7.05, P7.07)", () => {
  it("exposes all 16 tools with accurate read-only/destructive annotations, plus resources and prompts", async () => {
    const { client, server } = await createTestHarness();
    try {
      const toolsRes = await client.listTools();
      const toolNames = toolsRes.tools.map((t) => t.name);
      expect(toolNames).toEqual(
        expect.arrayContaining([
          "rebadge_inspect",
          "rebadge_plan",
          "rebadge_diff",
          "rebadge_discover",
          "rebadge_override_add",
          "rebadge_review_list",
          "rebadge_review_show",
          "rebadge_decide",
          "rebadge_apply",
          "rebadge_verify",
          "rebadge_undo",
          "rebadge_explain",
          "rebadge_sync_status",
          "rebadge_sync_radar",
          "rebadge_sync_run",
          "rebadge_evaluate",
        ]),
      );

      const diffTool = toolsRes.tools.find((t) => t.name === "rebadge_diff");
      expect(diffTool?.annotations?.readOnlyHint).toBe(true);
      expect(diffTool?.annotations?.destructiveHint).toBe(false);

      const applyTool = toolsRes.tools.find((t) => t.name === "rebadge_apply");
      expect(applyTool?.annotations?.destructiveHint).toBe(true);
      expect(applyTool?.annotations?.readOnlyHint).toBe(false);

      const inspectTool = toolsRes.tools.find((t) => t.name === "rebadge_inspect");
      expect(inspectTool?.annotations?.readOnlyHint).toBe(true);
      expect(inspectTool?.annotations?.destructiveHint).toBe(false);

      const resourcesRes = await client.listResources();
      expect(resourcesRes.resources.map((r) => r.uri)).toEqual(
        expect.arrayContaining([
          "rebadge://config",
          "rebadge://decisions",
          "rebadge://plan",
          "rebadge://advisories",
          "rebadge://schemas/config",
        ]),
      );

      const advResource = await client.readResource({ uri: "rebadge://advisories" });
      expect(advResource.contents.length).toBe(1);

      const promptsRes = await client.listPrompts();
      expect(promptsRes.prompts.map((p) => p.name)).toEqual(
        expect.arrayContaining(["rebrand-repo", "triage-review-queue", "sync-upstream"]),
      );
      const prompt = await client.getPrompt({
        name: "rebrand-repo",
        arguments: { from: "Acme Cloud", to: "North Star" },
      });
      expect(prompt.messages[0]?.content.type).toBe("text");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("enforces path sandbox, planHash drift check, open-review refusal, unknown-cluster nearest matches, and needsHuman advisories", async () => {
    const { client, server, vfs } = await createTestHarness();
    try {
      // 1. Path sandbox blocks repo-root escape
      const escape = await callJsonTool(client, "rebadge_plan", {
        configPath: "../../etc/passwd",
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(escape.isError).toBe(true);
      expect((escape.json.error as { code: string }).code).toBe("E_PATH_ESCAPE");

      // 2. Inspect surfaces needsHuman identity advisories (bundle-identity, url-scheme)
      const inspected = await callJsonTool(client, "rebadge_inspect", {
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(inspected.isError).toBe(false);
      const needsHuman = inspected.json.needsHumanAdvisories as { id: string }[];
      expect(needsHuman.map((a) => a.id)).toEqual(
        expect.arrayContaining(["bundle-identity", "url-scheme"]),
      );

      // 3. Plan returns planHash and open review clusters
      const planned = await callJsonTool(client, "rebadge_plan", {
        from: "Acme Cloud",
        to: "North Star",
        savePlan: true,
      });
      expect(planned.isError).toBe(false);
      const planHash = planned.json.planHash as string;
      expect(planHash).toBeTruthy();
      expect(await vfs.exists(".rebadge/plan.json")).toBe(true);

      // 4. Guardrail: apply with wrong planHash fails with E_PLAN_DRIFT
      const drift = await callJsonTool(client, "rebadge_apply", {
        planHash: "sha256:0000000000",
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(drift.isError).toBe(true);
      expect((drift.json.error as { code: string }).code).toBe("E_PLAN_DRIFT");

      // 5. Guardrail: apply with open review clusters refuses with E_REVIEW_REQUIRED
      const openRefused = await callJsonTool(client, "rebadge_apply", {
        planHash,
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(openRefused.isError).toBe(true);
      expect((openRefused.json.error as { code: string }).code).toBe("E_REVIEW_REQUIRED");

      // 6. Guardrail: hallucinated cluster ID returns E_UNKNOWN_CLUSTER with nearest matches
      const unknown = await callJsonTool(client, "rebadge_review_show", {
        clusterId: "c_nonexistent",
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(unknown.isError).toBe(true);
      const unknownErr = unknown.json.error as { code: string; remediation: string };
      expect(unknownErr.code).toBe("E_UNKNOWN_CLUSTER");
      expect(unknownErr.remediation).toContain("Nearest cluster IDs:");

      // 7. Paged review_list -> dryRun decide preview -> real decide -> apply -> verify -> undo
      const listPage1 = await callJsonTool(client, "rebadge_review_list", {
        from: "Acme Cloud",
        to: "North Star",
        limit: 1,
      });
      expect(listPage1.isError).toBe(false);
      const clustersPage1 = listPage1.json.clusters as { id: string }[];
      expect(clustersPage1.length).toBe(1);

      const allList = await callJsonTool(client, "rebadge_review_list", {
        from: "Acme Cloud",
        to: "North Star",
        limit: 50,
      });
      const openClusters = allList.json.clusters as {
        id: string;
        suggestedAction: "protect" | "rewrite" | "review";
      }[];
      expect(openClusters.length).toBeGreaterThan(0);

      // Dry-run decide preview does not write rebadge.decisions.jsonc
      const preview = await callJsonTool(client, "rebadge_decide", {
        clusterId: openClusters[0]?.id,
        action: "protect",
        reason: "Upstream docs link",
        dryRun: true,
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(preview.isError).toBe(false);
      expect(preview.json.dryRun).toBe(true);
      expect(await vfs.exists("rebadge.decisions.jsonc")).toBe(false);

      // Resolve all open clusters
      let latestPlanHash = planHash;
      for (const c of openClusters) {
        const show = await callJsonTool(client, "rebadge_review_show", {
          clusterId: c.id,
          from: "Acme Cloud",
          to: "North Star",
        });
        expect(show.isError).toBe(false);

        const dec = await callJsonTool(client, "rebadge_decide", {
          clusterId: c.id,
          action: c.suggestedAction === "rewrite" ? "rewrite" : "protect",
          reason: `Resolved ${c.id} from cluster cues`,
          from: "Acme Cloud",
          to: "North Star",
        });
        expect(dec.isError).toBe(false);
        latestPlanHash = dec.json.planHash as string;
      }

      // Apply with current planHash succeeds
      const applied = await callJsonTool(client, "rebadge_apply", {
        planHash: latestPlanHash,
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(applied.isError).toBe(false);
      expect(applied.json.appliedWithAllowOpen).toBe(false);
      expect((applied.json.filesModified as number) > 0).toBe(true);

      // Verify confirms clean rebrand & idempotence
      const verified = await callJsonTool(client, "rebadge_verify", {
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(verified.isError).toBe(false);
      expect(verified.json.passed).toBe(true);
      expect(verified.json.idempotent).toBe(true);

      // Undo restores original file bytes
      const undone = await callJsonTool(client, "rebadge_undo", {});
      expect(undone.isError).toBe(false);
      const restored = new TextDecoder().decode(await vfs.readBytes("src/app.ts"));
      expect(restored).toContain('APP_TITLE = "Acme Cloud"');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("discovers possible near-miss matches via rebadge_discover and saves overrides via rebadge_override_add", async () => {
    const { client, server, vfs } = await createTestHarness();
    try {
      await vfs.writeBytesAtomic(
        "rebadge.jsonc",
        new TextEncoder().encode(
          '// MCP config comment\n{\n  "version": 1,\n  "from": { "name": "Acme Cloud" },\n  "to": { "name": "North Star" }\n}\n',
        ),
      );
      await vfs.writeBytesAtomic(
        "src/extra.ts",
        new TextEncoder().encode(
          'export const k = "acme__Cloud";\nexport const u = "myacmecloudapp";\n',
        ),
      );

      const discovered = await callJsonTool(client, "rebadge_discover", {});
      expect(discovered.isError).toBe(false);
      const matches = discovered.json.possibleMatches as { text: string; suggestedTo: string }[];
      expect(matches.map((m) => [m.text, m.suggestedTo])).toEqual(
        expect.arrayContaining([
          ["acme__Cloud", "north__Star"],
          ["myacmecloudapp", "mynorthstarapp"],
        ]),
      );

      const saved = await callJsonTool(client, "rebadge_override_add", {
        overrides: matches.map((m) => ({
          from: m.text,
          to: m.suggestedTo,
          reason: "MCP accepted",
        })),
      });
      expect(saved.isError).toBe(false);
      expect(saved.json.added).toBe(2);

      const cfgText = new TextDecoder().decode(await vfs.readBytes("rebadge.jsonc"));
      expect(cfgText).toContain("// MCP config comment");
      expect(cfgText).toContain('"acme__Cloud"');

      // After adding overrides, rebadge_discover reports 0 remaining possible matches
      const after = await callJsonTool(client, "rebadge_discover", {});
      expect(after.isError).toBe(false);
      expect(after.json.totalCount).toBe(0);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("previews unified diff via rebadge_diff and applies from saved ADR-0004 planPath", async () => {
    const { client, server, vfs } = await createTestHarness();
    try {
      const planned = await callJsonTool(client, "rebadge_plan", {
        from: "Acme Cloud",
        to: "North Star",
        savePlan: true,
      });
      expect(planned.isError).toBe(false);
      const planHash = planned.json.planHash as string;
      expect(await vfs.exists(".rebadge/plan.json")).toBe(true);

      const diffRes = await callJsonTool(client, "rebadge_diff", {
        planPath: ".rebadge/plan.json",
        files: ["src/app.ts"],
      });
      expect(diffRes.isError).toBe(false);
      expect(diffRes.json.planHash).toBe(planHash);
      expect(String(diffRes.json.unifiedDiff)).toContain('+export const APP_TITLE = "North Star";');

      const applied = await callJsonTool(client, "rebadge_apply", {
        planHash,
        planPath: ".rebadge/plan.json",
        allowOpen: true,
      });
      expect(applied.isError).toBe(false);
      expect(applied.json.planHash).toBe(planHash);
      const updated = new TextDecoder().decode(await vfs.readBytes("src/app.ts"));
      expect(updated).toContain('APP_TITLE = "North Star"');

      // Semantic handoff tool is read-only and returns bounded packet
      const toolsRes = await client.listTools();
      const handoffTool = toolsRes.tools.find((t) => t.name === "rebadge_handoff");
      expect(handoffTool?.annotations?.readOnlyHint).toBe(true);
      expect(handoffTool?.annotations?.destructiveHint).toBe(false);

      const promptsRes = await client.listPrompts();
      expect(promptsRes.prompts.map((p) => p.name)).toContain("semantic-finish");

      const handoffRes = await callJsonTool(client, "rebadge_handoff", {
        from: "Acme Cloud",
        to: "North Star",
      });
      expect(handoffRes.isError).toBe(false);
      expect(handoffRes.json.kind).toBe("handoff");
      const handoffPayload = handoffRes.json.handoff as {
        alreadyHandled: { doNotRedundantlySearchFor: string[] };
        productCopyFiles: { path: string }[];
      };
      expect(handoffPayload.alreadyHandled.doNotRedundantlySearchFor).toContain("Acme Cloud");
      expect(handoffPayload.productCopyFiles.some((f) => f.path === "package.json")).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
