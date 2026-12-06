/**
 * CLI handlers for `rebadge diff` and `rebadge apply` (ADR-0004 plan artifact verification
 * + diff-before-apply preview and interactive TTY confirmation).
 */
import { createInterface } from "node:readline/promises";
import { EXIT_CODES, RebadgeError, type ExitCode } from "@rebadge/core";
import {
  applyPlan,
  buildPlan,
  checkPlanDrift,
  computePlanDiff,
  computePlanDiffFromArtifact,
  loadPlanArtifact,
  type PlanBuildResult,
  type PlanDiffResult,
} from "@rebadge/engine";
import type { PlanArtifact } from "@rebadge/presets";
import { buildPlanInput, type CommandContext, type CommandOutput } from "./commands.js";
import {
  buildSuccessEnvelope,
  formatDiffStat,
  formatUnifiedDiff,
  type NextAction,
} from "./output.js";

const DEFAULT_INTERACTIVE_DIFF_PREVIEW_LINES = 60;

async function promptQuestion(ctx: CommandContext, prompt: string): Promise<string> {
  if (ctx.promptLine) {
    return ctx.promptLine(prompt);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

async function resolvePlanAndDiff(
  ctx: CommandContext,
  options: { readonly maxLines?: number; readonly files?: readonly string[] } = {},
): Promise<{
  readonly plan: PlanArtifact;
  readonly planResult?: PlanBuildResult;
  readonly diff: PlanDiffResult;
  readonly warnings: readonly string[];
}> {
  const { flags } = ctx.args;
  if (flags.plan) {
    const plan = await loadPlanArtifact(ctx.vfs, flags.plan);
    const diff = await computePlanDiffFromArtifact(plan, ctx.vfs, options);
    return { plan, diff, warnings: [] };
  }
  const planResult = await buildPlan(buildPlanInput(ctx));
  const diff = computePlanDiff(planResult, options);
  return { plan: planResult.plan, planResult, diff, warnings: planResult.warnings };
}

async function validateApplyPreconditions(plan: PlanArtifact, ctx: CommandContext): Promise<void> {
  const { flags } = ctx.args;
  if (flags.planHash && flags.planHash !== plan.planHash) {
    throw new RebadgeError({
      code: "E_PLAN_DRIFT",
      message: `Expected plan hash "${flags.planHash}" does not match current plan "${plan.planHash}".`,
      remediation: "Re-run `rebadge plan` and confirm the updated plan hash before applying.",
    });
  }
  if (plan.review.length > 0 && !flags.allowOpen) {
    throw new RebadgeError({
      code: "E_REVIEW_REQUIRED",
      message: `Cannot apply plan while ${plan.review.length} review cluster(s) remain undecided.`,
      remediation:
        "Run `rebadge review` and `rebadge decide`, or pass `--allow-open` to keep undecided items untouched.",
    });
  }
  if (!flags.allowDirty) {
    const status = await ctx.vcs.status();
    if (status.isRepo && status.dirty) {
      throw new RebadgeError({
        code: "E_DIRTY_WORKTREE",
        message: `Git working tree has uncommitted changes (${status.modifiedFiles.length} file(s)).`,
        remediation: "Commit or stash your changes first, or pass `--allow-dirty` to proceed.",
      });
    }
  }
  const drift = await checkPlanDrift(plan, ctx.vfs);
  if (!drift.ok) {
    const firstChanged = drift.changedFiles[0];
    const firstMissing = drift.missingFiles[0] ?? drift.missingRenames[0];
    const detail = firstChanged
      ? `File "${firstChanged.path}" has changed since plan "${plan.planHash}" was built (expected ${firstChanged.expectedHash.slice(0, 12)}, got ${firstChanged.actualHash.slice(0, 12)}).`
      : `Planned path "${firstMissing ?? "unknown"}" no longer exists on disk.`;
    throw new RebadgeError({
      code: "E_PLAN_DRIFT",
      message: detail,
      remediation: "Re-run `rebadge plan` before applying.",
    });
  }
}

export async function handleDiffCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { flags, positionals } = ctx.args;
  const s = ctx.styler;
  const fileFilters = [
    ...(flags.path ? [flags.path] : []),
    ...positionals.filter((p) => p.length > 0),
  ];

  const { plan, diff, warnings } = await resolvePlanAndDiff(ctx, {
    ...(fileFilters.length > 0 ? { files: fileFilters } : {}),
    ...(flags.limit !== undefined ? { maxLines: flags.limit } : {}),
  });

  const next: NextAction[] = [];
  if (diff.stats.driftedFiles > 0) {
    next.push({
      command: "rebadge plan",
      why: `${diff.stats.driftedFiles} file(s) drifted since plan ${plan.planHash} was built`,
    });
  } else if (plan.summary.reviewClusters > 0) {
    next.push({
      command: "rebadge review list",
      why: `resolve ${plan.summary.reviewClusters} open review cluster(s) before applying`,
    });
  } else if (diff.stats.filesChanged > 0 || diff.stats.renames > 0) {
    next.push({
      command: flags.plan
        ? `rebadge apply --plan ${flags.plan}`
        : `rebadge apply --plan-hash ${plan.planHash}`,
      why: "apply the previewed changes transactionally",
    });
  } else {
    next.push({
      command: "rebadge verify",
      why: "confirm zero leftovers and idempotence",
    });
  }

  const lines: string[] = [
    `${s.bold("rebadge diff")}  ·  plan ${s.cyan(plan.planHash)}`,
    "",
    formatDiffStat(diff, s).trimEnd(),
  ];

  if (!flags.stat && diff.unifiedDiff.length > 0) {
    lines.push("");
    lines.push(formatUnifiedDiff(diff.unifiedDiff, s).trimEnd());
  }

  if (next.length > 0) {
    lines.push("");
    for (const item of next) {
      lines.push(`${s.bold("next:")} ${s.cyan(item.command)}  ${s.dim(`# ${item.why}`)}`);
    }
  }

  const exitCode: ExitCode =
    diff.stats.driftedFiles > 0 ? EXIT_CODES.PLAN_DRIFT : EXIT_CODES.SUCCESS;

  return {
    exitCode,
    envelope: buildSuccessEnvelope(
      "diff",
      {
        planHash: diff.planHash,
        stats: diff.stats,
        statSummary: diff.statSummary,
        files: diff.files.map((f) => ({
          path: f.path,
          insertions: f.insertions,
          deletions: f.deletions,
          editCount: f.editCount,
          drifted: f.drifted,
          ...(f.driftReason ? { driftReason: f.driftReason } : {}),
        })),
        renames: diff.renames,
        truncated: diff.truncated,
        omittedLines: diff.omittedLines,
        unifiedDiff: flags.stat ? "" : diff.unifiedDiff,
      },
      next,
      warnings,
    ),
    humanText: `${lines.join("\n")}\n`,
  };
}

export async function handleApplyCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { flags } = ctx.args;
  const s = ctx.styler;
  const isInteractive = !flags.json && !flags.yes && ctx.isInteractiveTty;

  let planToApply: PlanArtifact;
  let builtResult: PlanBuildResult | undefined;
  let warnings: readonly string[] = [];

  if (flags.plan) {
    planToApply = await loadPlanArtifact(ctx.vfs, flags.plan);
  } else {
    builtResult = await buildPlan(buildPlanInput(ctx));
    planToApply = builtResult.plan;
    warnings = builtResult.warnings;
  }

  const computeCurrentDiff = async (maxLines?: number): Promise<PlanDiffResult> => {
    const opts = maxLines !== undefined ? { maxLines } : {};
    return builtResult
      ? computePlanDiff(builtResult, opts)
      : computePlanDiffFromArtifact(planToApply, ctx.vfs, opts);
  };

  if (flags.dryRun) {
    await validateApplyPreconditions(planToApply, ctx);
    const diff = await computeCurrentDiff(flags.limit);
    const next: NextAction[] = [
      {
        command: flags.plan
          ? `rebadge apply --plan ${flags.plan}`
          : `rebadge apply --plan-hash ${planToApply.planHash}`,
        why: "apply these verified changes transactionally",
      },
    ];
    const lines = [
      `${s.bold("rebadge apply --dry-run")}  ·  plan ${s.cyan(planToApply.planHash)} ${s.dim("(no files modified)")}`,
      "",
      formatDiffStat(diff, s).trimEnd(),
    ];
    if (diff.unifiedDiff.length > 0) {
      lines.push("");
      lines.push(formatUnifiedDiff(diff.unifiedDiff, s).trimEnd());
    }
    lines.push("");
    for (const item of next) {
      lines.push(`${s.bold("next:")} ${s.cyan(item.command)}  ${s.dim(`# ${item.why}`)}`);
    }
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "apply.dry-run",
        {
          applied: false,
          planHash: planToApply.planHash,
          stats: diff.stats,
          statSummary: diff.statSummary,
          unifiedDiff: diff.unifiedDiff,
          truncated: diff.truncated,
          omittedLines: diff.omittedLines,
        },
        next,
        warnings,
      ),
      humanText: `${lines.join("\n")}\n`,
    };
  }

  const hasChanges = planToApply.files.length > 0 || planToApply.renames.length > 0;
  let diffPreviewShown = false;

  if (isInteractive && hasChanges) {
    await validateApplyPreconditions(planToApply, ctx);
    const previewDiff = await computeCurrentDiff(
      flags.diff ? flags.limit : DEFAULT_INTERACTIVE_DIFF_PREVIEW_LINES,
    );
    const writeOut = ctx.writeStdout ?? ((chunk: string) => process.stdout.write(chunk));

    writeOut(`\n${s.bold("Pending changes")} · plan ${s.cyan(planToApply.planHash)}\n\n`);
    writeOut(formatDiffStat(previewDiff, s));
    if (previewDiff.unifiedDiff.length > 0) {
      writeOut(`\n${formatUnifiedDiff(previewDiff.unifiedDiff, s)}`);
    }
    diffPreviewShown = true;

    let confirmed = false;
    let promptText = previewDiff.truncated
      ? `\nApply plan ${planToApply.planHash}? [y]es / [N]o / [d] full diff: `
      : `\nApply plan ${planToApply.planHash}? [y]es / [N]o: `;

    while (true) {
      const answer = (await promptQuestion(ctx, promptText)).trim().toLowerCase();
      if (answer === "d" && previewDiff.truncated) {
        const fullDiff = await computeCurrentDiff();
        writeOut(`\n${formatUnifiedDiff(fullDiff.unifiedDiff, s)}`);
        promptText = `\nApply plan ${planToApply.planHash}? [y]es / [N]o: `;
        continue;
      }
      confirmed = answer === "y" || answer === "yes";
      break;
    }

    if (!confirmed) {
      const next: NextAction[] = [
        { command: "rebadge diff", why: "inspect changes again before applying" },
        {
          command: `rebadge apply --plan-hash ${planToApply.planHash} --yes`,
          why: "apply without interactive prompt",
        },
      ];
      return {
        exitCode: EXIT_CODES.SUCCESS,
        envelope: buildSuccessEnvelope(
          "apply",
          {
            planHash: planToApply.planHash,
            cancelled: true,
            filesModified: 0,
            renamesApplied: 0,
          },
          next,
          warnings,
        ),
        humanText: `Apply cancelled for plan ${planToApply.planHash}. No files were modified.\n`,
      };
    }
  }

  let preApplyDiffText = "";
  if (flags.diff && !diffPreviewShown && !flags.json) {
    const diff = await computeCurrentDiff(flags.limit);
    const parts = [formatDiffStat(diff, s).trimEnd()];
    if (diff.unifiedDiff.length > 0) {
      parts.push(formatUnifiedDiff(diff.unifiedDiff, s).trimEnd());
    }
    preApplyDiffText = `${parts.join("\n\n")}\n\n`;
  }

  const result = await applyPlan(planToApply, {
    vfs: ctx.vfs,
    vcs: ctx.vcs,
    proc: ctx.proc,
    reporter: ctx.reporter,
    allowOpenReview: flags.allowOpen,
    allowDirty: flags.allowDirty,
    ...(flags.planHash ? { expectedPlanHash: flags.planHash } : {}),
    regenerate: flags.regenerate,
    commit: flags.commit,
    ...(flags.message ? { commitMessage: flags.message } : {}),
    cwdForProcess: ctx.cwd,
  });

  const next: NextAction[] = [
    { command: "rebadge verify", why: "confirm zero leftovers and idempotence" },
    { command: "rebadge undo", why: "restore working tree byte-for-byte if needed" },
  ];
  const humanText = `${preApplyDiffText}Applied plan ${result.planHash}: ${result.filesModified} file(s) modified, ${result.renamesApplied} rename(s).\nLedger: ${result.ledgerPath}\n`;

  return {
    exitCode: EXIT_CODES.SUCCESS,
    envelope: buildSuccessEnvelope("apply", result, next, warnings),
    humanText,
  };
}
