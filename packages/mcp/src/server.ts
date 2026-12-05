/**
 * @rebadge/mcp — MCP Server exposing 13 rebadge tools, 5 resources, and 3 prompts over stdio (P7.04, P7.05).
 */
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ALL_ADAPTERS } from "@rebadge/adapters";
import { RebadgeError } from "@rebadge/core";
import {
  appendRecordedDecision,
  applyPlan,
  buildPlan,
  DEFAULT_CONFIG_PATH,
  DEFAULT_DECISIONS_PATH,
  detectOldBrand,
  evaluateRepo,
  explainTarget,
  GitVcs,
  NodeFileSystem,
  NodeProcessPort,
  NullReporter,
  syncRadar,
  syncRun,
  syncStatus,
  TOOL_VERSION,
  undoPlan,
  verifyRepo,
  type AdapterHook,
  type FileSystem,
  type ProcessPort,
  type Reporter,
  type Vcs,
} from "@rebadge/engine";
import { errorTool, findNearestClusterIds, okTool, safeRelPath } from "./helpers.js";
import { registerResourcesAndPrompts } from "./resources.js";

export interface RebadgeMcpServerOptions {
  readonly cwd: string;
  readonly vfs?: FileSystem;
  readonly vcs?: Vcs;
  readonly proc?: ProcessPort;
  readonly adapters?: readonly AdapterHook[];
  readonly reporter?: Reporter;
}

const READ_ONLY_HINTS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const DESTRUCTIVE_HINTS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/**
 * Create a configured `McpServer` bound strictly to `options.cwd` (and injectable VFS/VCS ports).
 */
export function createRebadgeMcpServer(options: RebadgeMcpServerOptions): McpServer {
  const root = path.resolve(options.cwd);
  const proc = options.proc ?? new NodeProcessPort();
  const vfs = options.vfs ?? new NodeFileSystem(root);
  const vcs = options.vcs ?? new GitVcs(root, proc);
  const adapters = options.adapters ?? ALL_ADAPTERS;
  const reporter = options.reporter ?? new NullReporter();

  const server = new McpServer({ name: "rebadge", version: TOOL_VERSION });

  const makePlanInput = (args: {
    configPath?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    presets?: readonly string[] | undefined;
  }) => {
    const cfgPath = args.configPath
      ? safeRelPath(root, args.configPath, DEFAULT_CONFIG_PATH)
      : undefined;
    return {
      vfs,
      vcs,
      adapters,
      reporter,
      ...(cfgPath ? { configPath: cfgPath } : {}),
      ...(args.from && args.to
        ? {
            cliOverrides: {
              from: args.from,
              to: args.to,
              ...(args.presets ? { presets: args.presets } : {}),
            },
          }
        : args.presets
          ? { cliOverrides: { presets: args.presets } }
          : {}),
    };
  };

  // 1. rebadge_inspect
  server.registerTool(
    "rebadge_inspect",
    {
      title: "Inspect repository brand surfaces & advisories",
      description:
        "Read-only scan returning detected adapters, brand surface counts, and advisories (including `needsHuman` identity-class items).",
      inputSchema: {
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const cfgPath = safeRelPath(root, args.configPath, DEFAULT_CONFIG_PATH);
        const hasConfig = await vfs.exists(cfgPath);
        let input = makePlanInput(args);
        if (!hasConfig && !args.from && !args.to) {
          const detected = await detectOldBrand(vfs);
          const inferredFrom = detected[0]?.name ?? "RebadgePlaceholderBrand";
          input = {
            ...input,
            cliOverrides: {
              from: inferredFrom,
              to: `${inferredFrom} Next`,
              ...(args.presets ? { presets: args.presets } : {}),
            },
          };
        }
        const planRes = await buildPlan(input);
        const surfaceMap: Record<string, number> = {};
        for (const occ of planRes.occurrences) {
          surfaceMap[occ.surface] = (surfaceMap[occ.surface] ?? 0) + 1;
        }
        const needsHumanAdvisories = planRes.plan.advisories
          .filter((a) => a.needsHuman)
          .map((a) => ({ id: a.id, severity: a.severity, title: a.title, status: a.status }));
        return okTool({
          ok: true,
          kind: "inspect",
          configUsed: hasConfig,
          adapters: planRes.adapterDetections,
          surfaceMap,
          advisories: planRes.plan.advisories,
          needsHumanAdvisories,
          next: [{ tool: "rebadge_plan", why: "Build deterministic rebrand plan" }],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 2. rebadge_plan
  server.registerTool(
    "rebadge_plan",
    {
      title: "Build deterministic rebrand plan",
      description:
        "Builds a dry-run plan and returns summary metrics, planHash, open review cluster count, and needsHuman advisories.",
      inputSchema: {
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
        savePlan: z.boolean().optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const planRes = await buildPlan(makePlanInput(args));
        if (args.savePlan) {
          const planPath = safeRelPath(root, ".rebadge/plan.json", ".rebadge/plan.json");
          await vfs.writeBytesAtomic(
            planPath,
            new TextEncoder().encode(`${JSON.stringify(planRes.plan, null, 2)}\n`),
          );
        }
        const needsHumanAdvisories = planRes.plan.advisories
          .filter((a) => a.needsHuman)
          .map((a) => ({
            id: a.id,
            severity: a.severity,
            title: a.title,
            why: a.why,
            needsHuman: a.needsHuman,
          }));
        return okTool({
          ok: true,
          kind: "plan",
          planHash: planRes.plan.planHash,
          configHash: planRes.plan.inputs.configHash,
          summary: planRes.plan.summary,
          openReviewClusterCount: planRes.openReviewClusters.length,
          topReviewClusterIds: planRes.openReviewClusters.slice(0, 10).map((c) => c.id),
          needsHumanAdvisories,
          advisoryCount: planRes.plan.advisories.length,
          warnings: planRes.warnings,
          next:
            planRes.openReviewClusters.length > 0
              ? [{ tool: "rebadge_review_list", why: "Review open clusters before applying" }]
              : [
                  {
                    tool: "rebadge_apply",
                    why: `Apply plan with planHash ${planRes.plan.planHash}`,
                  },
                ],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 3. rebadge_review_list
  server.registerTool(
    "rebadge_review_list",
    {
      title: "List open review clusters (paged)",
      description:
        "Returns a token-cheap paged list of open review clusters with stable IDs, surface, count, suggested action, and confidence.",
      inputSchema: {
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
        limit: z.number().int().positive().max(100).optional(),
        cursor: z.string().optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const planRes = await buildPlan(makePlanInput(args));
        const open = planRes.openReviewClusters;
        const offset = args.cursor ? Math.max(0, Number.parseInt(args.cursor, 10) || 0) : 0;
        const limit = args.limit ?? 20;
        const slice = open.slice(offset, offset + limit);
        const nextCursor = offset + limit < open.length ? String(offset + limit) : null;

        return okTool({
          ok: true,
          kind: "review.list",
          planHash: planRes.plan.planHash,
          total: open.length,
          offset,
          limit,
          truncated: nextCursor !== null,
          nextCursor,
          clusters: slice.map((c) => ({
            id: c.id,
            surface: c.surface,
            matchedText: c.matchedText,
            occurrences: c.occurrenceIds.length,
            files: c.files.length,
            suggestedAction: c.explanation.suggestedAction,
            confidence: c.explanation.confidence,
            ownershipCue: c.explanation.ownershipCue,
            summary: c.explanation.summary,
          })),
          next:
            nextCursor !== null
              ? [
                  {
                    tool: "rebadge_review_list",
                    why: `Fetch next page with cursor "${nextCursor}"`,
                  },
                ]
              : slice.length > 0
                ? [{ tool: "rebadge_review_show", why: "Inspect full context for a cluster ID" }]
                : [{ tool: "rebadge_apply", why: "All review clusters resolved; ready to apply" }],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 4. rebadge_review_show
  server.registerTool(
    "rebadge_review_show",
    {
      title: "Show full detail for one review cluster",
      description:
        "Returns sample snippets, affected files, ownership cues, confidence, and consequence-if-wrong for a cluster ID.",
      inputSchema: {
        clusterId: z.string().min(1),
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const planRes = await buildPlan(makePlanInput(args));
        const cluster = planRes.clusters.find((c) => c.id === args.clusterId);
        if (!cluster) {
          const nearest = findNearestClusterIds(
            args.clusterId,
            planRes.clusters.map((c) => c.id),
          );
          throw new RebadgeError({
            code: "E_UNKNOWN_CLUSTER",
            message: `Cluster "${args.clusterId}" was not found in the current plan.`,
            remediation:
              nearest.length > 0
                ? `Nearest cluster IDs: ${nearest.join(", ")}. Run rebadge_review_list to view open IDs.`
                : "Run rebadge_review_list to view open cluster IDs.",
          });
        }
        return okTool({
          ok: true,
          kind: "review.show",
          cluster,
          next: [
            {
              tool: "rebadge_decide",
              why: `Record a protect or rewrite decision with reason for ${cluster.id}`,
            },
          ],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 5. rebadge_decide
  server.registerTool(
    "rebadge_decide",
    {
      title: "Record a durable decision for a cluster or pattern",
      description:
        "Persists a protect/rewrite decision with rationale into rebadge.decisions.jsonc. Supports dryRun preview.",
      inputSchema: {
        clusterId: z.string().optional(),
        action: z.enum(["protect", "rewrite"]),
        reason: z.string().min(1),
        by: z.string().optional(),
        pattern: z.string().optional(),
        surface: z.string().optional(),
        path: z.string().optional(),
        dryRun: z.boolean().optional(),
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        if (!args.clusterId && !args.pattern && !args.surface && !args.path) {
          throw new RebadgeError({
            code: "E_USAGE",
            message:
              "Provide either `clusterId` or at least one selector (`pattern`, `surface`, `path`).",
            remediation: "Call `rebadge_review_list` to find cluster IDs.",
          });
        }
        if (args.clusterId) {
          const current = await buildPlan(makePlanInput(args));
          if (!current.clusters.some((c) => c.id === args.clusterId)) {
            const nearest = findNearestClusterIds(
              args.clusterId,
              current.clusters.map((c) => c.id),
            );
            throw new RebadgeError({
              code: "E_UNKNOWN_CLUSTER",
              message: `Cluster "${args.clusterId}" was not found in the current plan.`,
              remediation:
                nearest.length > 0
                  ? `Nearest cluster IDs: ${nearest.join(", ")}.`
                  : "Call `rebadge_review_list` to list current cluster IDs.",
            });
          }
        }
        const matchObj =
          args.pattern || args.surface || args.path
            ? {
                ...(args.pattern ? { pattern: args.pattern } : {}),
                ...(args.surface ? { surface: args.surface } : {}),
                ...(args.path ? { path: args.path } : {}),
              }
            : undefined;
        const entry = {
          ...(args.clusterId ? { cluster: args.clusterId } : {}),
          ...(matchObj ? { match: matchObj } : {}),
          action: args.action,
          reason: args.reason,
          by: args.by ?? "agent:mcp",
        };
        if (args.dryRun) {
          return okTool({
            ok: true,
            kind: "decide.preview",
            dryRun: true,
            decisionsPath: DEFAULT_DECISIONS_PATH,
            wouldWrite: entry,
          });
        }
        await appendRecordedDecision(vfs, entry);
        const updated = await buildPlan(makePlanInput(args));
        return okTool({
          ok: true,
          kind: "decide",
          recorded: entry,
          remainingOpenClusters: updated.openReviewClusters.length,
          planHash: updated.plan.planHash,
          next:
            updated.openReviewClusters.length > 0
              ? [{ tool: "rebadge_review_list", why: "Continue reviewing remaining clusters" }]
              : [
                  {
                    tool: "rebadge_apply",
                    why: `Apply plan with planHash ${updated.plan.planHash}`,
                  },
                ],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 6. rebadge_apply
  server.registerTool(
    "rebadge_apply",
    {
      title: "Apply a planned rebrand transactionally",
      description:
        "Destructive write operation requiring `planHash` from `rebadge_plan`. Refuses if open review items remain unless `allowOpen: true`.",
      inputSchema: {
        planHash: z.string().min(1),
        allowOpen: z.boolean().optional(),
        allowDirty: z.boolean().optional(),
        regenerate: z.boolean().optional(),
        commit: z.boolean().optional(),
        commitMessage: z.string().optional(),
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
      },
      annotations: DESTRUCTIVE_HINTS,
    },
    async (args) => {
      try {
        const planRes = await buildPlan(makePlanInput(args));
        const applied = await applyPlan(planRes.plan, {
          vfs,
          vcs,
          proc,
          reporter,
          expectedPlanHash: args.planHash,
          allowOpenReview: args.allowOpen ?? false,
          allowDirty: args.allowDirty ?? false,
          regenerate: args.regenerate ?? false,
          commit: args.commit ?? false,
          ...(args.commitMessage ? { commitMessage: args.commitMessage } : {}),
          cwdForProcess: root,
        });
        return okTool({
          ok: true,
          kind: "apply",
          appliedWithAllowOpen: Boolean(args.allowOpen && planRes.openReviewClusters.length > 0),
          planHash: applied.planHash,
          filesModified: applied.filesModified,
          renamesApplied: applied.renamesApplied,
          ledgerPath: applied.ledgerPath,
          commitSha: applied.commitSha ?? null,
          needsHumanAdvisories: planRes.plan.advisories
            .filter((a) => a.needsHuman)
            .map((a) => ({ id: a.id, severity: a.severity, title: a.title, why: a.why })),
          next: [{ tool: "rebadge_verify", why: "Verify zero leftovers and idempotence" }],
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 7. rebadge_verify
  server.registerTool(
    "rebadge_verify",
    {
      title: "Verify post-conditions after rebrand",
      description:
        "Checks for brand leftovers, second-pass idempotence, lockfile freshness, and optionally runs project oracle commands.",
      inputSchema: {
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
        runOracle: z.boolean().optional(),
        strict: z.boolean().optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const res = await verifyRepo({
          ...makePlanInput(args),
          proc,
          runOracle: args.runOracle ?? false,
          strict: args.strict ?? false,
        });
        return okTool({
          ok: true,
          kind: "verify",
          passed: res.ok,
          idempotent: res.idempotent,
          leftoverCount: res.leftovers.length,
          openReviewCount: res.openReviewCount,
          actionAdvisoryCount: res.actionAdvisoryCount,
          collisionsDetected: res.collisionsDetected,
          adapterChecks: res.adapterChecks,
          oracle: res.oracle,
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 8. rebadge_undo
  server.registerTool(
    "rebadge_undo",
    {
      title: "Undo the last applied rebrand",
      description:
        "Destructive write operation reversing edits and renames from `.rebadge/ledger.json`.",
      inputSchema: { planHash: z.string().optional() },
      annotations: DESTRUCTIVE_HINTS,
    },
    async (args) => {
      try {
        const res = await undoPlan({
          vfs,
          ...(args.planHash ? { planHash: args.planHash } : {}),
        });
        return okTool({ ok: true, kind: "undo", ...res });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 9. rebadge_explain
  server.registerTool(
    "rebadge_explain",
    {
      title: "Explain why a cluster, occurrence, or file was decided",
      description:
        "Returns the winning policy rule and complete rule-evaluation trace for a cluster ID, occurrence ID, or file[:line].",
      inputSchema: {
        target: z.string().min(1),
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const planRes = await buildPlan(makePlanInput(args));
        return okTool({
          ok: true,
          kind: "explain",
          explanation: explainTarget(planRes, args.target),
        });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 10. rebadge_sync_status
  server.registerTool(
    "rebadge_sync_status",
    {
      title: "Check upstream sync status",
      description:
        "Reports unmerged upstream commits, force-push detection, config drift, and git-trailer recovery state.",
      inputSchema: {
        upstreamRef: z.string().optional(),
        snapshotBranch: z.string().optional(),
        configPath: z.string().optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const cfgPath = args.configPath
          ? safeRelPath(root, args.configPath, DEFAULT_CONFIG_PATH)
          : undefined;
        const res = await syncStatus({
          cwd: root,
          vfs,
          vcs,
          proc,
          adapters,
          reporter,
          ...(cfgPath ? { configPath: cfgPath } : {}),
          ...(args.upstreamRef ? { upstreamRef: args.upstreamRef } : {}),
          ...(args.snapshotBranch ? { snapshotBranch: args.snapshotBranch } : {}),
        });
        return okTool({ ok: true, kind: "sync.status", ...res });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 11. rebadge_sync_radar
  server.registerTool(
    "rebadge_sync_radar",
    {
      title: "Inspect new upstream identifiers before merging",
      description:
        "Read-only throwaway worktree scan reporting new external domains, telemetry keys, state paths, and advisories.",
      inputSchema: {
        upstreamRef: z.string().optional(),
        snapshotBranch: z.string().optional(),
        configPath: z.string().optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const cfgPath = args.configPath
          ? safeRelPath(root, args.configPath, DEFAULT_CONFIG_PATH)
          : undefined;
        const res = await syncRadar({
          cwd: root,
          vfs,
          vcs,
          proc,
          adapters,
          reporter,
          ...(cfgPath ? { configPath: cfgPath } : {}),
          ...(args.upstreamRef ? { upstreamRef: args.upstreamRef } : {}),
          ...(args.snapshotBranch ? { snapshotBranch: args.snapshotBranch } : {}),
        });
        return okTool({ ok: true, kind: "sync.radar", ...res });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 12. rebadge_sync_run
  server.registerTool(
    "rebadge_sync_run",
    {
      title: "Rebrand upstream snapshot and merge into current branch",
      description:
        "Creates a deterministic rebranded snapshot commit and merges into the current branch (unless `snapshotOnly: true`). Never auto-resolves; never pushes.",
      inputSchema: {
        upstreamRef: z.string().optional(),
        snapshotBranch: z.string().optional(),
        snapshotOnly: z.boolean().optional(),
        allowDirty: z.boolean().optional(),
        configPath: z.string().optional(),
      },
      annotations: DESTRUCTIVE_HINTS,
    },
    async (args) => {
      try {
        const cfgPath = args.configPath
          ? safeRelPath(root, args.configPath, DEFAULT_CONFIG_PATH)
          : undefined;
        const res = await syncRun({
          cwd: root,
          vfs,
          vcs,
          proc,
          adapters,
          reporter,
          ...(cfgPath ? { configPath: cfgPath } : {}),
          ...(args.upstreamRef ? { upstreamRef: args.upstreamRef } : {}),
          ...(args.snapshotBranch ? { snapshotBranch: args.snapshotBranch } : {}),
          snapshotOnly: args.snapshotOnly ?? false,
          allowDirty: args.allowDirty ?? false,
        });
        return okTool({ ok: true, kind: "sync.run", ...res });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  // 13. rebadge_evaluate
  server.registerTool(
    "rebadge_evaluate",
    {
      title: "Produce an evaluation scorecard for the current repo",
      description:
        "Read-only evaluation measuring invariants, rewrite/protect/review metrics, leftover counts, and optional oracle pass/fail.",
      inputSchema: {
        configPath: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        presets: z.array(z.string()).optional(),
        runOracle: z.boolean().optional(),
      },
      annotations: READ_ONLY_HINTS,
    },
    async (args) => {
      try {
        const scorecard = await evaluateRepo({
          ...makePlanInput(args),
          projectName: path.basename(root),
          proc,
          runOracle: args.runOracle ?? false,
        });
        return okTool({ ok: true, kind: "evaluate", scorecard });
      } catch (err) {
        return errorTool(err);
      }
    },
  );

  registerResourcesAndPrompts(server, vfs);
  return server;
}

/**
 * Start the rebadge MCP server over stdio bound to `cwd`.
 */
export async function startMcpServer(cwd: string): Promise<void> {
  const server = createRebadgeMcpServer({ cwd });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export interface InMemoryMcpSession {
  readonly server: McpServer;
  readonly client: Client;
  callJsonTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{
    readonly isError: boolean;
    readonly rawBytes: number;
    readonly json: Record<string, unknown>;
  }>;
  close(): Promise<void>;
}

/**
 * Connect an in-process MCP Client to a fresh rebadge MCP Server over `InMemoryTransport`
 * for deterministic conformance tests and scripted-agent evaluations (P7.05, P7.08).
 */
export async function createInMemoryMcpSession(
  options: RebadgeMcpServerOptions,
): Promise<InMemoryMcpSession> {
  const server = createRebadgeMcpServer(options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "rebadge-scripted-agent", version: TOOL_VERSION });
  await client.connect(clientTransport);

  return {
    server,
    client,
    async callJsonTool(name, args) {
      const res = await client.callTool({ name, arguments: args });
      const content = Array.isArray(res.content) ? res.content : [];
      const firstText = content.find((c): c is { type: "text"; text: string } => c.type === "text");
      const raw = firstText?.text ?? "{}";
      return {
        isError: Boolean(res.isError),
        rawBytes: Buffer.byteLength(raw, "utf8"),
        json: JSON.parse(raw) as Record<string, unknown>,
      };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}
