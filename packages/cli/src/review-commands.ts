/**
 * CLI handlers for `rebadge review list|show` and `rebadge decide` (P3.08, P7.02, P7.03, P7.07).
 */
import { EXIT_CODES, RebadgeError } from "@rebadge/core";
import { appendRecordedDecision, buildPlan } from "@rebadge/engine";
import { findNearestClusterIds } from "@rebadge/mcp";
import {
  buildPlanInput,
  planNextActions,
  type CommandContext,
  type CommandOutput,
} from "./commands.js";
import {
  buildSuccessEnvelope,
  formatClusterDetail,
  formatReviewList,
  type NextAction,
} from "./output.js";

export async function handleReviewCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { positionals, flags } = ctx.args;
  const s = ctx.styler;
  const planRes = await buildPlan(buildPlanInput(ctx));
  const sub = positionals[0] ?? "list";

  if (sub === "show") {
    const clusterId = positionals[1];
    if (!clusterId) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: "Missing cluster ID for `rebadge review show <clusterId>`.",
        remediation: "Run `rebadge review list` to see open cluster IDs.",
      });
    }
    const cluster = planRes.clusters.find((c) => c.id === clusterId);
    if (!cluster) {
      const nearest = findNearestClusterIds(
        clusterId,
        planRes.clusters.map((c) => c.id),
      );
      throw new RebadgeError({
        code: "E_UNKNOWN_CLUSTER",
        message: `Cluster "${clusterId}" not found in current plan.`,
        remediation:
          nearest.length > 0
            ? `Nearest cluster IDs: ${nearest.join(", ")}. Run \`rebadge review list\` to list open IDs.`
            : "Run `rebadge review list` to list current cluster IDs.",
      });
    }
    const next: NextAction[] = [
      {
        command: `rebadge decide ${cluster.id} --as ${cluster.explanation.suggestedAction === "rewrite" ? "rewrite" : "protect"} --reason "<why>"`,
        why: "record a durable decision for this cluster",
      },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("review.show", { cluster }, next, planRes.warnings),
      humanText: formatClusterDetail(cluster, next, s),
    };
  }

  // Default: review list with pagination (--limit, --cursor)
  const open = planRes.openReviewClusters;
  const offset = flags.cursor ? Math.max(0, Number.parseInt(flags.cursor, 10) || 0) : 0;
  const limit = flags.limit ?? 25;
  const page = open.slice(offset, offset + limit);
  const nextCursor = offset + limit < open.length ? String(offset + limit) : null;

  const next: NextAction[] = [];
  if (nextCursor !== null) {
    next.push({
      command: `rebadge review list --cursor ${nextCursor} --limit ${limit}`,
      why: `view next page (${open.length - offset - page.length} remaining)`,
    });
  }
  if (page.length > 0) {
    next.push({
      command: `rebadge review show ${page[0]?.id ?? "<id>"}`,
      why: "inspect sample occurrences and consequences",
    });
  } else {
    next.push({
      command: `rebadge apply --plan-hash ${planRes.plan.planHash}`,
      why: "apply the plan (0 open review clusters)",
    });
  }

  return {
    exitCode: EXIT_CODES.SUCCESS,
    envelope: buildSuccessEnvelope(
      "review.list",
      {
        total: open.length,
        offset,
        limit,
        truncated: nextCursor !== null,
        nextCursor,
        clusters: page,
      },
      next,
      planRes.warnings,
    ),
    humanText: formatReviewList(page, open.length, next, s),
  };
}

export async function handleDecideCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { positionals, flags } = ctx.args;
  const clusterId = positionals[0];
  const action = flags.as;
  if (action !== "protect" && action !== "rewrite") {
    throw new RebadgeError({
      code: "E_USAGE",
      message: `Missing or invalid \`--as\` action ("${action ?? ""}").`,
      remediation: 'Pass `--as protect` or `--as rewrite` with `--reason "<why>"`.',
    });
  }
  if (!flags.reason) {
    throw new RebadgeError({
      code: "E_USAGE",
      message: "Missing `--reason` for `rebadge decide`.",
      remediation: 'Provide a short rationale via `--reason "<why>"`.',
    });
  }
  if (!clusterId && !flags.pattern && !flags.surface && !flags.path) {
    throw new RebadgeError({
      code: "E_USAGE",
      message:
        "Must specify either a `<clusterId>` or pattern selectors (`--pattern`, `--surface`, `--path`).",
      remediation: 'Run `rebadge decide <clusterId> --as protect --reason "<why>"`.',
    });
  }

  if (clusterId) {
    const current = await buildPlan(buildPlanInput(ctx));
    if (!current.clusters.some((c) => c.id === clusterId)) {
      const nearest = findNearestClusterIds(
        clusterId,
        current.clusters.map((c) => c.id),
      );
      throw new RebadgeError({
        code: "E_UNKNOWN_CLUSTER",
        message: `Cluster "${clusterId}" not found in current plan.`,
        remediation:
          nearest.length > 0
            ? `Nearest cluster IDs: ${nearest.join(", ")}.`
            : "Run `rebadge review list` to list open cluster IDs.",
      });
    }
  }

  const matchObj =
    flags.pattern || flags.surface || flags.path
      ? {
          ...(flags.pattern ? { pattern: flags.pattern } : {}),
          ...(flags.surface ? { surface: flags.surface } : {}),
          ...(flags.path ? { path: flags.path } : {}),
        }
      : undefined;

  const decidedAction: "protect" | "rewrite" = action;
  const entry = {
    ...(clusterId ? { cluster: clusterId } : {}),
    ...(matchObj ? { match: matchObj } : {}),
    action: decidedAction,
    reason: flags.reason,
    by: flags.by ?? "user",
  };

  if (flags.dryRun) {
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("decide.preview", { dryRun: true, wouldWrite: entry }, []),
      humanText: `Dry-run preview (not written):\n${JSON.stringify(entry, null, 2)}\n`,
    };
  }

  await appendRecordedDecision(ctx.vfs, entry);

  const planRes = await buildPlan(buildPlanInput(ctx));
  const next = planNextActions(planRes);
  const label = clusterId ?? JSON.stringify(matchObj);

  return {
    exitCode: EXIT_CODES.SUCCESS,
    envelope: buildSuccessEnvelope(
      "decide",
      {
        recorded: { cluster: clusterId, match: matchObj, action, reason: flags.reason },
        remainingOpenClusters: planRes.openReviewClusters.length,
        planHash: planRes.plan.planHash,
      },
      next,
      planRes.warnings,
    ),
    humanText: `Recorded decision (${action}) for ${label}. Remaining open review clusters: ${planRes.openReviewClusters.length}.\n`,
  };
}
