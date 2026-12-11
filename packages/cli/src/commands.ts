/**
 * CLI command handlers built over @rebadge/engine and @rebadge/presets (P3.05–P3.12).
 */
import path from "node:path";
import { EXIT_CODES, RebadgeError, type ExitCode } from "@rebadge/core";
import {
  BASE_PRESET,
  getJsonSchema,
  type JsonEnvelope,
  type NamedSchemaKey,
} from "@rebadge/presets";
import {
  appendAdvisoryAcknowledgement,
  buildPlan,
  buildSemanticHandoff,
  DEFAULT_CONFIG_PATH,
  detectOldBrand,
  evaluateRepo,
  explainTarget,
  listRepoPaths,
  loadResolvedConfig,
  normalizeSafeRelPath,
  renderInitialConfigJsonc,
  renderPlanDiff,
  renderPlanMarkdown,
  serializePlanArtifact,
  TOOL_VERSION,
  undoPlan,
  verifyRepo,
  type AdapterHook,
  type FileSystem,
  type PlanBuildResult,
  type ProcessPort,
  type Reporter,
  type Vcs,
} from "@rebadge/engine";
import type { ParsedCliArgs } from "./args.js";
import {
  AGENT_DOCS_SNIPPET,
  buildSuccessEnvelope,
  formatConfigExplain,
  formatDoctor,
  formatEvaluate,
  formatExplain,
  formatHandoff,
  formatPlanSummary,
  formatUnifiedDiff,
  formatVerify,
  HELP_TEXT,
  type NextAction,
  type Styler,
} from "./output.js";
import { handleApplyCommand, handleDiffCommand } from "./diff-apply-commands.js";
import { handleDiscoverCommand, handleOverrideCommand } from "./discover-command.js";
import { handleDecideCommand, handleReviewCommand } from "./review-commands.js";
import { handleSkillsCommand } from "./skills-command.js";
import { handleSyncCommand } from "./sync-command.js";

export interface CommandContext {
  readonly args: ParsedCliArgs;
  readonly cwd: string;
  readonly vfs: FileSystem;
  readonly vcs: Vcs;
  readonly proc: ProcessPort;
  readonly adapters: readonly AdapterHook[];
  readonly reporter: Reporter;
  readonly styler: Styler;
  readonly isInteractiveTty: boolean;
  readonly writeStdout?: (chunk: string) => void;
  readonly promptLine?: (question: string) => Promise<string>;
  readonly startMcpServer?: (cwd: string) => Promise<void>;
}

export interface CommandOutput {
  readonly exitCode: ExitCode;
  readonly envelope: JsonEnvelope;
  readonly humanText: string;
  readonly rawText?: string;
}

export function buildPlanInput(ctx: CommandContext) {
  const { flags } = ctx.args;
  const from =
    flags.from ?? (ctx.args.command === "quick-plan" ? ctx.args.positionals[0] : undefined);
  const to = flags.to ?? (ctx.args.command === "quick-plan" ? ctx.args.positionals[1] : undefined);

  const hasOverrides = from !== undefined || to !== undefined || flags.presets !== undefined;

  return {
    vfs: ctx.vfs,
    vcs: ctx.vcs,
    adapters: ctx.adapters,
    reporter: ctx.reporter,
    ...(flags.config ? { configPath: flags.config } : {}),
    ...(flags.includeUntracked ? { includeUntracked: true } : {}),
    ...(hasOverrides
      ? {
          cliOverrides: {
            ...(from !== undefined ? { from } : {}),
            ...(to !== undefined ? { to } : {}),
            ...(flags.presets !== undefined ? { presets: flags.presets } : {}),
          },
        }
      : {}),
  };
}

export function planNextActions(res: PlanBuildResult): readonly NextAction[] {
  const actions: NextAction[] = [];
  if (res.plan.summary.reviewClusters > 0) {
    actions.push({
      command: "rebadge review list",
      why: `resolve ${res.plan.summary.reviewClusters} open review cluster(s)`,
    });
  } else if (res.plan.summary.filesChanged > 0 || res.plan.summary.renames > 0) {
    actions.push({
      command: "rebadge diff",
      why: "preview exact unified diff before applying",
    });
    actions.push({
      command: `rebadge apply --plan-hash ${res.plan.planHash}`,
      why: "apply the planned edits transactionally",
    });
  }
  if (res.plan.summary.actionAdvisories > 0) {
    actions.push({
      command: "rebadge doctor",
      why: `inspect ${res.plan.summary.actionAdvisories} open action advisory(ies)`,
    });
  }
  if (res.possibleMatches.length > 0) {
    actions.push({
      command: "rebadge discover",
      why: `inspect ${res.possibleMatches.length} possible near-miss brand variant(s)`,
    });
  }
  if (actions.length === 0) {
    actions.push({
      command: "rebadge verify",
      why: "confirm zero leftovers and idempotence",
    });
  }
  return actions;
}

const VALID_SCHEMAS: ReadonlySet<NamedSchemaKey> = new Set([
  "config",
  "decisions",
  "plan",
  "report",
  "advisory",
  "scorecard",
]);

export async function dispatchCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { command, positionals, flags } = ctx.args;
  const s = ctx.styler;

  if (command === "help") {
    const topic = positionals[0];
    const next: NextAction[] = [
      { command: 'rebadge "<Old Brand>" "<New Brand>"', why: "preview a zero-config rebrand plan" },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "help",
        { version: TOOL_VERSION, help: HELP_TEXT, ...(topic ? { command: topic } : {}) },
        next,
      ),
      humanText: HELP_TEXT,
    };
  }

  if (command === "version") {
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("version", { version: TOOL_VERSION }, []),
      humanText: `rebadge ${TOOL_VERSION}\n`,
    };
  }

  if (command === "agent-docs") {
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("agent-docs", { markdown: AGENT_DOCS_SNIPPET }, [
        { command: "rebadge mcp", why: "start the MCP stdio server" },
      ]),
      humanText: AGENT_DOCS_SNIPPET,
    };
  }

  if (command === "schema") {
    const target = (positionals[0] ?? "config") as NamedSchemaKey;
    if (!VALID_SCHEMAS.has(target)) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: `Unknown schema "${positionals[0]}".`,
        remediation: `Choose one of: ${[...VALID_SCHEMAS].join(", ")}.`,
      });
    }
    const schema = getJsonSchema(target);
    const jsonText = `${JSON.stringify(schema, null, 2)}\n`;
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("schema", { name: target, schema }, []),
      humanText: jsonText,
      rawText: jsonText,
    };
  }

  // Fail fast on unsafe/escaping repo-relative path flags before running any expensive scan/plan.
  if (flags.out !== undefined) {
    normalizeSafeRelPath(flags.out);
  }
  if (flags.config !== undefined) {
    normalizeSafeRelPath(flags.config);
  }
  if (flags.plan !== undefined) {
    normalizeSafeRelPath(flags.plan);
  }

  if (command === "init") {
    const detected = await detectOldBrand(ctx.vfs);
    const fromBrand = flags.from ?? detected[0]?.name;
    const toBrand = flags.to;

    if (!fromBrand) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: "Could not automatically detect the current brand name.",
        remediation: 'Pass `--from "<Old Brand>" --to "<New Brand>"` to `rebadge init`.',
      });
    }
    if (!toBrand) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: `Detected old brand "${fromBrand}" (${detected[0]?.source ?? "flag"}), but missing \`--to\`.`,
        remediation: `Run \`rebadge init --from "${fromBrand}" --to "<New Brand>"\`.`,
      });
    }

    // Detect ecosystem presets across full repository paths (consistent with `scan`/`plan`)
    const presetSet = new Set<string>(flags.presets ?? ["oss-attribution"]);
    if (!flags.presets) {
      const files = await listRepoPaths(ctx.vfs, ctx.vcs, BASE_PRESET.ignoreGlobs ?? []);
      for (const adapter of ctx.adapters) {
        const det = await adapter.detect(ctx.vfs, files);
        if (det) {
          for (const p of det.suggestedPresets) presetSet.add(p);
        }
      }
      if (await ctx.vfs.exists("package.json")) {
        presetSet.add("node-monorepo");
      }
    }
    const presets = [...presetSet];
    const configPath = flags.config ?? DEFAULT_CONFIG_PATH;
    const content = renderInitialConfigJsonc({ from: fromBrand, to: toBrand, presets });
    await ctx.vfs.writeBytesAtomic(configPath, new TextEncoder().encode(content));

    const planRes = await buildPlan({
      ...buildPlanInput(ctx),
      configPath,
    });
    const next = planNextActions(planRes);
    const humanText = `Wrote ${configPath}\n\n${formatPlanSummary(planRes, next, s)}`;

    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "init",
        {
          configPath,
          detectedCandidates: detected,
          presets,
          plan: planRes.plan,
        },
        next,
        planRes.warnings,
      ),
      humanText,
    };
  }

  if (command === "quick-plan" || command === "plan" || command === "scan") {
    const planRes = await buildPlan(buildPlanInput(ctx));
    const next = planNextActions(planRes);

    if (flags.save && command === "quick-plan" && flags.from === undefined) {
      const oldName = positionals[0];
      const newName = positionals[1];
      if (oldName && newName) {
        const cfg = renderInitialConfigJsonc({
          from: oldName,
          to: newName,
          presets: [...(flags.presets ?? ["oss-attribution"])],
        });
        await ctx.vfs.writeBytesAtomic(
          flags.config ?? DEFAULT_CONFIG_PATH,
          new TextEncoder().encode(cfg),
        );
      }
    }

    if (flags.out) {
      const serialized =
        flags.format === "diff"
          ? renderPlanDiff(planRes)
          : flags.format === "md"
            ? renderPlanMarkdown(planRes)
            : serializePlanArtifact(planRes.plan);
      await ctx.vfs.writeBytesAtomic(flags.out, new TextEncoder().encode(serialized));
    }

    let exitCode: ExitCode = EXIT_CODES.SUCCESS;
    if (flags.check) {
      if (planRes.plan.summary.reviewClusters > 0) {
        exitCode = EXIT_CODES.REVIEW_REQUIRED;
      } else if (planRes.plan.summary.filesChanged > 0 || planRes.plan.summary.renames > 0) {
        exitCode = EXIT_CODES.VERIFICATION_FAILED;
      }
    }

    let humanText: string;
    if (flags.format === "diff") {
      humanText = formatUnifiedDiff(renderPlanDiff(planRes), s);
    } else if (flags.format === "md") {
      humanText = renderPlanMarkdown(planRes);
    } else if (flags.format === "json") {
      humanText = serializePlanArtifact(planRes.plan);
    } else {
      humanText = formatPlanSummary(planRes, next, s);
    }

    const kind = command === "scan" ? "scan" : "plan";
    const scanLimit = flags.limit ?? 50;
    const slicedClusters = planRes.clusters.slice(0, scanLimit);
    const slicedPossible = planRes.possibleMatches.slice(0, scanLimit);
    const clustersTruncated = planRes.clusters.length > slicedClusters.length;
    const possibleMatchesTruncated = planRes.possibleMatches.length > slicedPossible.length;
    const data =
      command === "scan"
        ? {
            planHash: planRes.plan.planHash,
            summary: planRes.plan.summary,
            adapters: planRes.adapterDetections,
            clusters: slicedClusters,
            clustersTotal: planRes.clusters.length,
            clustersTruncated,
            advisories: planRes.plan.advisories,
            possibleMatches: slicedPossible,
            possibleMatchesTotal: planRes.possibleMatches.length,
            possibleMatchesTruncated,
            truncated: clustersTruncated || possibleMatchesTruncated,
          }
        : planRes.plan;

    return {
      exitCode,
      envelope: buildSuccessEnvelope(kind, data, next, planRes.warnings),
      humanText,
    };
  }

  if (command === "doctor") {
    if (positionals[0] === "ack") {
      const advisoryId = positionals[1];
      if (!advisoryId) {
        throw new RebadgeError({
          code: "E_USAGE",
          message: "Missing advisory ID for `rebadge doctor ack <advisoryId>`.",
          remediation: 'Run `rebadge doctor ack <id> --reason "<why>"`.',
        });
      }
      if (!flags.reason) {
        throw new RebadgeError({
          code: "E_USAGE",
          message: "Missing `--reason` for advisory acknowledgement.",
          remediation: `Run \`rebadge doctor ack ${advisoryId} --reason "<reason>"\`.`,
        });
      }
      const updated = await appendAdvisoryAcknowledgement(ctx.vfs, {
        advisoryId,
        reason: flags.reason,
        by: flags.by ?? "user",
      });
      const next: NextAction[] = [
        { command: "rebadge doctor", why: "verify remaining advisories" },
      ];
      return {
        exitCode: EXIT_CODES.SUCCESS,
        envelope: buildSuccessEnvelope(
          "doctor.ack",
          { advisoryId, acknowledgements: updated.acknowledgements },
          next,
        ),
        humanText: `Acknowledged advisory "${advisoryId}".\n`,
      };
    }

    const configPath = flags.config ?? DEFAULT_CONFIG_PATH;
    const hasConfig = await ctx.vfs.exists(configPath);
    let planInput = buildPlanInput(ctx);
    if (!hasConfig && !flags.from && !flags.to) {
      const detected = await detectOldBrand(ctx.vfs);
      const inferredFrom = detected[0]?.name ?? "RebadgePlaceholderBrand";
      const inferredTo = `${inferredFrom} Next`;
      planInput = {
        ...planInput,
        cliOverrides: {
          from: inferredFrom,
          to: inferredTo,
          ...(flags.presets ? { presets: flags.presets } : {}),
        },
      };
    }

    const planRes = await buildPlan(planInput);
    const advisories = planRes.plan.advisories;
    const openAction = advisories.filter((a) => a.severity === "action" && a.status === "open");
    const surfaceMap: Record<string, number> = {};
    for (const occ of planRes.occurrences) {
      surfaceMap[occ.surface] = (surfaceMap[occ.surface] ?? 0) + 1;
    }

    const next: NextAction[] =
      openAction.length > 0
        ? [
            {
              command: `rebadge doctor ack ${openAction[0]?.id ?? "<id>"} --reason "<reviewed>"`,
              why: `acknowledge open action advisory after reviewing`,
            },
          ]
        : [{ command: "rebadge plan", why: "proceed to planning" }];

    return {
      exitCode: openAction.length > 0 ? EXIT_CODES.ACTION_ADVISORIES : EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "doctor",
        {
          advisories,
          openActionCount: openAction.length,
          staleDecisions: planRes.staleDecisions,
          surfaceMap,
          adapters: planRes.adapterDetections,
          configUsed: hasConfig,
        },
        next,
        planRes.warnings,
      ),
      humanText: formatDoctor(advisories, next, s),
    };
  }

  if (command === "review") {
    return handleReviewCommand(ctx);
  }

  if (command === "decide") {
    return handleDecideCommand(ctx);
  }

  if (command === "diff") {
    return handleDiffCommand(ctx);
  }

  if (command === "apply") {
    return handleApplyCommand(ctx);
  }

  if (command === "verify") {
    const verify = await verifyRepo({
      ...buildPlanInput(ctx),
      proc: ctx.proc,
      runOracle: flags.oracle,
      strict: flags.strict,
      cwdForProcess: ctx.cwd,
    });

    let exitCode: ExitCode = EXIT_CODES.SUCCESS;
    if (!verify.ok) {
      if (
        verify.leftovers.length > 0 ||
        !verify.idempotent ||
        !verify.oracle.passed ||
        !verify.adapterChecks.every((c) => c.passed)
      ) {
        exitCode = EXIT_CODES.VERIFICATION_FAILED;
      } else if (verify.openReviewCount > 0) {
        exitCode = EXIT_CODES.REVIEW_REQUIRED;
      } else if (verify.actionAdvisoryCount > 0) {
        exitCode = EXIT_CODES.ACTION_ADVISORIES;
      } else {
        exitCode = EXIT_CODES.VERIFICATION_FAILED;
      }
    }

    const next: NextAction[] = verify.ok
      ? [{ command: "rebadge doctor", why: "review any remaining informational advisories" }]
      : [
          {
            command: "rebadge plan --format diff",
            why: "inspect remaining unapplied edits or leftovers",
          },
        ];

    return {
      exitCode,
      envelope: buildSuccessEnvelope(
        "verify",
        {
          ok: verify.ok,
          leftoversCount: verify.leftovers.length,
          leftovers: verify.leftovers.slice(0, 50),
          idempotent: verify.idempotent,
          openReviewCount: verify.openReviewCount,
          actionAdvisoryCount: verify.actionAdvisoryCount,
          adapterChecks: verify.adapterChecks,
          oracle: verify.oracle,
        },
        next,
        verify.planResult.warnings,
      ),
      humanText: formatVerify(verify, next, s),
    };
  }

  if (command === "handoff") {
    const planRes = await buildPlan(buildPlanInput(ctx));
    const handoff = await buildSemanticHandoff({
      ...buildPlanInput(ctx),
      existingPlan: planRes,
      ...(flags.limit !== undefined ? { maxSamples: flags.limit } : {}),
    });
    if (flags.out) {
      await ctx.vfs.writeBytesAtomic(
        flags.out,
        new TextEncoder().encode(`${JSON.stringify(handoff, null, 2)}\n`),
      );
    }
    const next: NextAction[] = handoff.verifiedClean
      ? [
          {
            command: "rebadge verify --oracle",
            why: "run project build/typecheck/tests after completing semantic follow-ups",
          },
        ]
      : [
          {
            command: "rebadge plan",
            why: "finish mechanical rebrand steps before semantic handoff edits",
          },
        ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("handoff", handoff, next, planRes.warnings),
      humanText: formatHandoff(handoff, next, s),
    };
  }

  if (command === "undo") {
    const undone = await undoPlan({
      vfs: ctx.vfs,
      ...(flags.planHash ? { planHash: flags.planHash } : {}),
      reporter: ctx.reporter,
    });
    const next: NextAction[] = [
      { command: "rebadge plan", why: "inspect the restored repository" },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("undo", undone, next),
      humanText: `Restored plan ${undone.planHash}: ${undone.filesRestored} file(s) restored, ${undone.renamesReverted} rename(s) reverted.\n`,
    };
  }

  if (command === "config") {
    const resolved = await loadResolvedConfig({
      vfs: ctx.vfs,
      ...(flags.config ? { configPath: flags.config } : {}),
      ...(flags.from && flags.to
        ? {
            cliOverrides: {
              from: flags.from,
              to: flags.to,
              ...(flags.presets ? { presets: flags.presets } : {}),
            },
          }
        : {}),
    });
    const next: NextAction[] = [
      { command: "rebadge plan", why: "preview plan with this configuration" },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "config.explain",
        {
          configPath: resolved.configPath,
          configHash: resolved.configHash,
          from: resolved.from,
          to: resolved.to,
          presets: resolved.presetData.presetIds,
          presetHashes: resolved.presetData.presetHashes,
          policyRuleCount: resolved.policyRules.length,
          decisionsCount: resolved.decisions.decisions.length,
          acknowledgementsCount: resolved.decisions.acknowledgements.length,
        },
        next,
      ),
      humanText: formatConfigExplain(resolved, next, s),
    };
  }

  if (command === "explain") {
    const target = positionals[0];
    if (!target) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: "Missing target for `rebadge explain <clusterId|occurrenceId|file[:line]>`.",
        remediation: "Pass a cluster ID (c_...), occurrence ID (occ_...), or file path.",
      });
    }
    const planRes = await buildPlan(buildPlanInput(ctx));
    const explained = explainTarget(planRes, target);
    const next: NextAction[] = [{ command: "rebadge plan", why: "view overall plan summary" }];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("explain", explained, next, planRes.warnings),
      humanText: formatExplain(explained, next, s),
    };
  }

  if (command === "evaluate") {
    const scorecard = await evaluateRepo({
      ...buildPlanInput(ctx),
      projectName: path.basename(ctx.cwd),
      proc: ctx.proc,
      runOracle: flags.oracle,
    });
    if (flags.out) {
      await ctx.vfs.writeBytesAtomic(
        flags.out,
        new TextEncoder().encode(`${JSON.stringify(scorecard, null, 2)}\n`),
      );
    }
    const allPassed = scorecard.invariants.every((i) => i.passed) && scorecard.oracle.passed;
    const next: NextAction[] = allPassed
      ? [{ command: "rebadge plan", why: "review and apply the rebrand" }]
      : [{ command: "rebadge doctor", why: "investigate failed evaluation checks" }];
    return {
      exitCode: allPassed ? EXIT_CODES.SUCCESS : EXIT_CODES.VERIFICATION_FAILED,
      envelope: buildSuccessEnvelope("evaluate", scorecard, next),
      humanText: formatEvaluate(scorecard, next, s),
    };
  }

  if (command === "mcp") {
    if (!ctx.startMcpServer) {
      throw new RebadgeError({
        code: "E_INTERNAL",
        message: "MCP server runtime is not attached to this CLI invocation.",
        remediation: "Run `rebadge mcp` via the installed CLI binary.",
      });
    }
    await ctx.startMcpServer(ctx.cwd);
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("mcp", { started: true }, []),
      humanText: "",
    };
  }

  if (command === "discover") {
    return handleDiscoverCommand(ctx);
  }

  if (command === "override") {
    return handleOverrideCommand(ctx);
  }

  if (command === "skills") {
    return handleSkillsCommand(ctx);
  }

  if (command === "sync") {
    return handleSyncCommand(ctx);
  }

  throw new RebadgeError({
    code: "E_USAGE",
    message: `Unhandled command "${command}".`,
    remediation: "Run `rebadge --help`.",
  });
}
