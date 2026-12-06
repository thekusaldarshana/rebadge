/**
 * MCP tools for Possible Match Discovery (`rebadge_discover`) and custom exact overrides
 * (`rebadge_override_add`) preserving JSONC comments (ADR-0003).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  appendConfigOverrides,
  buildPlan,
  DEFAULT_CONFIG_PATH,
  type BuildPlanOptions,
  type FileSystem,
} from "@rebadge/engine";
import { errorTool, okTool, safeRelPath } from "./helpers.js";

export interface DiscoverToolsDeps {
  readonly root: string;
  readonly vfs: FileSystem;
  readonly makePlanInput: (args: {
    configPath?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    presets?: readonly string[] | undefined;
  }) => BuildPlanOptions;
}

const READ_ONLY_HINTS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const WRITE_CONFIG_HINTS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function registerDiscoverTools(server: McpServer, deps: DiscoverToolsDeps): void {
  const { root, vfs, makePlanInput } = deps;

  server.registerTool(
    "rebadge_discover",
    {
      title: "Discover possible non-canonical & near-miss brand matches",
      description:
        "Read-only Track-2 scan returning non-canonical style variants (e.g. `acme__Cloud`, `ACME:cloud`) and unaligned substrings (e.g. `myacmecloudapp`) with suggested replacements that can be accepted via `rebadge_override_add`.",
      inputSchema: {
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
        kind: z.enum(["all", "non-canonical-style", "unaligned-substring"]).optional(),
        limit: z.number().int().positive().max(100).optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const planRes = await buildPlan(makePlanInput(args));
        const filtered =
          args.kind && args.kind !== "all"
            ? planRes.possibleMatches.filter((m) => m.kind === args.kind)
            : planRes.possibleMatches;
        const limit = args.limit ?? 50;
        const items = filtered.slice(0, limit);
        return okTool({
          ok: true,
          kind: "discover",
          totalCount: filtered.length,
          shownCount: items.length,
          possibleMatches: items,
          next:
            items.length > 0
              ? [
                  {
                    tool: "rebadge_override_add",
                    why: "Persist selected possible matches into rebadge.jsonc overrides",
                  },
                ]
              : [{ tool: "rebadge_plan", why: "Proceed with exact rebrand plan" }],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  server.registerTool(
    "rebadge_override_add",
    {
      title: "Add custom exact match override(s) to rebadge.jsonc",
      description:
        "Appends or updates exact `{ from, to, reason? }` match overrides in `rebadge.jsonc` while preserving comments and formatting.",
      inputSchema: {
        configPath: z.string().optional(),
        overrides: z
          .array(
            z.object({
              from: z.string().min(1),
              to: z.string().min(1),
              reason: z.string().optional(),
            }),
          )
          .min(1),
      },
      annotations: WRITE_CONFIG_HINTS,
    },
    async (args) => {
      try {
        const cfgPath = safeRelPath(root, args.configPath, DEFAULT_CONFIG_PATH);
        const saved = await appendConfigOverrides(
          vfs,
          args.overrides.map((o) => ({
            from: o.from,
            to: o.to,
            ...(o.reason !== undefined ? { reason: o.reason } : {}),
          })),
          cfgPath,
        );
        return okTool({
          ok: true,
          kind: "override.add",
          ...saved,
          next: [{ tool: "rebadge_plan", why: "Rebuild plan incorporating the new overrides" }],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );
}
