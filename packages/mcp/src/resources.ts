/**
 * MCP Resources & Prompts registration for @rebadge/mcp (P7.04, P7.05).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DEFAULT_CONFIG_PATH, DEFAULT_DECISIONS_PATH, type FileSystem } from "@rebadge/engine";
import { ADVISORY_CATALOG, getJsonSchema } from "@rebadge/presets";

export function registerResourcesAndPrompts(server: McpServer, vfs: FileSystem): void {
  server.registerResource(
    "config",
    "rebadge://config",
    {
      title: "Current rebadge.jsonc",
      description: "Repository rebadge configuration file if present.",
      mimeType: "application/json",
    },
    async (uri) => {
      const text = (await vfs.exists(DEFAULT_CONFIG_PATH))
        ? new TextDecoder().decode(await vfs.readBytes(DEFAULT_CONFIG_PATH))
        : JSON.stringify({ present: false, path: DEFAULT_CONFIG_PATH });
      return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
    },
  );

  server.registerResource(
    "decisions",
    "rebadge://decisions",
    {
      title: "Recorded decisions (rebadge.decisions.jsonc)",
      description: "Durable human/agent review decisions and advisory acknowledgements.",
      mimeType: "application/json",
    },
    async (uri) => {
      const text = (await vfs.exists(DEFAULT_DECISIONS_PATH))
        ? new TextDecoder().decode(await vfs.readBytes(DEFAULT_DECISIONS_PATH))
        : JSON.stringify({ version: 1, decisions: [], acknowledgements: [] });
      return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
    },
  );

  server.registerResource(
    "plan",
    "rebadge://plan",
    {
      title: "Saved plan artifact (.rebadge/plan.json)",
      description: "Latest saved dry-run plan artifact if present.",
      mimeType: "application/json",
    },
    async (uri) => {
      const planPath = ".rebadge/plan.json";
      const text = (await vfs.exists(planPath))
        ? new TextDecoder().decode(await vfs.readBytes(planPath))
        : JSON.stringify({ present: false, path: planPath });
      return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
    },
  );

  server.registerResource(
    "advisories",
    "rebadge://advisories",
    {
      title: "Advisory Catalog",
      description: "Built-in advisory definitions including needsHuman identity-class flags.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(ADVISORY_CATALOG, null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    "config-schema",
    "rebadge://schemas/config",
    {
      title: "Rebadge Config JSON Schema v1",
      description: "Draft-2020-12 JSON Schema for rebadge.jsonc.",
      mimeType: "application/schema+json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/schema+json",
          text: JSON.stringify(getJsonSchema("config"), null, 2),
        },
      ],
    }),
  );

  server.registerPrompt(
    "rebrand-repo",
    {
      title: "Rebrand this repository safely with rebadge",
      description:
        "Step-by-step agent workflow for rebranding a cloned codebase using rebadge MCP tools.",
      argsSchema: {
        from: z.string().describe("Existing brand name in the repository"),
        to: z.string().describe("Target new brand name"),
      },
    },
    ({ from, to }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Rebrand this repository from "${from}" to "${to}" using ONLY rebadge MCP tools:`,
              "1. Call `rebadge_inspect` to map brand surfaces, detected adapters, and `needsHuman` advisories.",
              "2. Call `rebadge_plan` and note the returned `planHash` and `openReviewClusterCount`.",
              "3. If open review clusters exist, paginate `rebadge_review_list` -> inspect with `rebadge_review_show` -> record reasoned decisions with `rebadge_decide` (never blindly protect everything or blindly rewrite external links).",
              "4. NEVER decide `needsHuman: true` identity advisories (bundle IDs, signing keys, update feeds, OAuth clients, domains) alone — present them explicitly to the human.",
              "5. Call `rebadge_apply` with the exact `planHash` from the final plan.",
              "6. Call `rebadge_verify` to confirm zero leftovers and idempotence.",
              "7. Never run global sed/find-replace and never text-edit lockfiles.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "triage-review-queue",
    {
      title: "Triage open rebadge review clusters",
      description:
        "Inspect and record reasoned protect/rewrite decisions for every open review cluster.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Triage all open rebadge review clusters:",
              "1. Call `rebadge_review_list` to get the current page of open cluster IDs.",
              "2. For each cluster, call `rebadge_review_show` to examine snippets, ownershipCue, confidence, and consequenceIfWrong.",
              "3. Decide `protect` for upstream/third-party external references (upstream GitHub repos, third-party npm packages, copyright/attribution) and `rewrite` only for identifiers owned by the fork.",
              "4. Call `rebadge_decide` with a clear, specific `reason` for every cluster.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "sync-upstream",
    {
      title: "Sync rebranded fork with upstream",
      description:
        "Inspect new upstream identifiers with radar, then run deterministic snapshot sync.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Sync this rebranded fork with upstream safely:",
              "1. Call `rebadge_sync_status` to check divergence, force-pushes, and config drift.",
              "2. Call `rebadge_sync_radar` to review newly introduced external domains, telemetry keys, state paths, or advisories.",
              "3. Record decisions with `rebadge_decide` for any newly surfaced upstream identifiers.",
              "4. Call `rebadge_sync_run` (rebadge never auto-resolves merge conflicts and never pushes).",
              "5. Surface any conflict hotspots and `needsHuman` advisories to the human, then run `rebadge_verify`.",
            ].join("\n"),
          },
        },
      ],
    }),
  );
}
