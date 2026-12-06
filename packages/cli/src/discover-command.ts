/**
 * CLI handlers for `rebadge discover` (Possible Match Discovery + interactive/auto acceptance)
 * and `rebadge override` (comment-preserving custom exact match overrides in rebadge.jsonc).
 */
import { createInterface } from "node:readline/promises";
import {
  EXIT_CODES,
  RebadgeError,
  sanitizeTerminalText,
  type ExactOverride,
  type PossibleMatchGroup,
} from "@rebadge/core";
import {
  appendConfigOverrides,
  applyPlan,
  buildPlan,
  DEFAULT_CONFIG_PATH,
  loadResolvedConfig,
} from "@rebadge/engine";
import { buildPlanInput, type CommandContext, type CommandOutput } from "./commands.js";
import { buildSuccessEnvelope, type NextAction, type Styler } from "./output.js";

function formatPossibleMatchesHuman(
  groups: readonly PossibleMatchGroup[],
  next: readonly NextAction[],
  s: Styler,
): string {
  const lines: string[] = [];
  if (groups.length === 0) {
    lines.push(s.green("No additional possible matches discovered."));
  } else {
    lines.push(
      `${s.bold("Possible matches")} (${groups.length} distinct candidate(s) not in canonical forms):`,
    );
    lines.push("");
    for (const g of groups) {
      const badge = g.kind === "non-canonical-style" ? s.yellow("[style]") : s.dim("[substring]");
      lines.push(
        `  ${badge}  ${s.bold(sanitizeTerminalText(g.text))}  →  ${s.green(sanitizeTerminalText(g.suggestedTo))}  ${s.dim(`(${g.count}x in ${g.files.length} file(s))`)}`,
      );
      const sample = g.samples[0];
      if (sample) {
        lines.push(
          `    ${s.dim(`${sample.file}:${sample.line}`)}  ${sanitizeTerminalText(sample.snippet.trim())}`,
        );
      }
    }
  }
  if (next.length > 0) {
    lines.push("");
    for (const item of next) {
      lines.push(`${s.bold("next:")} ${s.cyan(item.command)}  ${s.dim(`# ${item.why}`)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

async function promptInteractiveAcceptance(
  groups: readonly PossibleMatchGroup[],
  s: Styler,
): Promise<{ readonly accepted: ExactOverride[]; readonly applyNow: boolean }> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const accepted: ExactOverride[] = [];
  let acceptAll = false;
  let applyNow = false;

  try {
    process.stdout.write(
      `\n${s.bold("Interactive possible-match review")} (${groups.length} candidate(s)):\n`,
    );
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (!g) continue;
      if (acceptAll) {
        accepted.push({
          from: g.text,
          to: g.suggestedTo,
          reason: `Accepted discovered possible match (${g.kind})`,
        });
        continue;
      }

      process.stdout.write(
        `\n[${i + 1}/${groups.length}] ${s.bold(sanitizeTerminalText(g.text))} → ${s.green(sanitizeTerminalText(g.suggestedTo))} (${g.kind}, ${g.count}x in ${g.files.length} file(s))\n`,
      );
      for (const sample of g.samples.slice(0, 2)) {
        process.stdout.write(
          `  ${s.dim(`${sample.file}:${sample.line}`)}  ${sanitizeTerminalText(sample.snippet.trim())}\n`,
        );
      }
      const rawAnswer = (
        await rl.question("  Add override? [y]es / [N]o / [e]dit replacement / [a]ll / [q]uit: ")
      )
        .trim()
        .toLowerCase();

      if (rawAnswer === "q") break;
      if (rawAnswer === "a") {
        acceptAll = true;
        accepted.push({
          from: g.text,
          to: g.suggestedTo,
          reason: `Accepted discovered possible match (${g.kind})`,
        });
      } else if (rawAnswer === "y") {
        accepted.push({
          from: g.text,
          to: g.suggestedTo,
          reason: `Accepted discovered possible match (${g.kind})`,
        });
      } else if (rawAnswer === "e") {
        const customTo = (await rl.question(`  Replacement for "${g.text}": `)).trim();
        if (customTo.length > 0) {
          accepted.push({
            from: g.text,
            to: customTo,
            reason: `Custom override for discovered possible match (${g.kind})`,
          });
        }
      }
    }

    if (accepted.length > 0) {
      const applyAnswer = (
        await rl.question(
          `\nAccepted ${accepted.length} override(s). Run plan + apply immediately? [y/N]: `,
        )
      )
        .trim()
        .toLowerCase();
      applyNow = applyAnswer === "y" || applyAnswer === "yes";
    }
  } finally {
    rl.close();
  }

  return { accepted, applyNow };
}

export async function handleDiscoverCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { flags } = ctx.args;
  const s = ctx.styler;
  const planRes = await buildPlan(buildPlanInput(ctx));

  const kindFilter = flags.kind;
  if (
    kindFilter !== undefined &&
    kindFilter !== "all" &&
    kindFilter !== "non-canonical-style" &&
    kindFilter !== "unaligned-substring"
  ) {
    throw new RebadgeError({
      code: "E_USAGE",
      message: `Unknown --kind value "${kindFilter}".`,
      remediation:
        "Use `--kind all`, `--kind non-canonical-style`, or `--kind unaligned-substring`.",
    });
  }

  const candidates =
    kindFilter && kindFilter !== "all"
      ? planRes.possibleMatches.filter((m) => m.kind === kindFilter)
      : planRes.possibleMatches;

  if (candidates.length === 0) {
    const next: NextAction[] = [{ command: "rebadge plan", why: "inspect exact rebrand plan" }];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "discover",
        { possibleMatches: [], accepted: [], applied: null },
        next,
        planRes.warnings,
      ),
      humanText: formatPossibleMatchesHuman([], next, s),
    };
  }

  let toAccept: ExactOverride[] = [];
  let shouldApply = flags.apply;

  if (flags.accept || flags.yes) {
    toAccept = candidates.map((g) => ({
      from: g.text,
      to: g.suggestedTo,
      reason: `Accepted discovered possible match (${g.kind})`,
    }));
  } else if (!flags.json && process.stdin.isTTY && process.stdout.isTTY) {
    const interactive = await promptInteractiveAcceptance(candidates, s);
    toAccept = interactive.accepted;
    if (interactive.applyNow) shouldApply = true;
  }

  if (toAccept.length === 0) {
    const next: NextAction[] = [
      {
        command: "rebadge discover --accept",
        why: `save all ${candidates.length} discovered candidate(s) as overrides in rebadge.jsonc`,
      },
      {
        command: `rebadge override add "${candidates[0]?.text ?? ""}" "${candidates[0]?.suggestedTo ?? ""}"`,
        why: "add a single custom override selectively",
      },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "discover",
        { possibleMatches: candidates, accepted: [], applied: null },
        next,
        planRes.warnings,
      ),
      humanText: formatPossibleMatchesHuman(candidates, next, s),
    };
  }

  const configPath = flags.config ?? DEFAULT_CONFIG_PATH;
  const saved = await appendConfigOverrides(ctx.vfs, toAccept, configPath);

  let appliedResult = null;
  let updatedPlanHash: string | null = null;
  if (shouldApply) {
    const freshPlan = await buildPlan(buildPlanInput(ctx));
    updatedPlanHash = freshPlan.plan.planHash;
    appliedResult = await applyPlan(freshPlan.plan, {
      vfs: ctx.vfs,
      vcs: ctx.vcs,
      proc: ctx.proc,
      reporter: ctx.reporter,
      allowOpenReview: flags.allowOpen,
      allowDirty: flags.allowDirty,
      regenerate: flags.regenerate,
      commit: flags.commit,
      ...(flags.message ? { commitMessage: flags.message } : {}),
      cwdForProcess: ctx.cwd,
    });
  }

  const next: NextAction[] = appliedResult
    ? [{ command: "rebadge verify", why: "verify zero leftovers and idempotence" }]
    : [
        { command: "rebadge plan", why: "rebuild plan including the newly added overrides" },
        { command: "rebadge apply", why: "apply the updated plan" },
      ];

  const lines = [
    `Saved ${saved.added} new override(s) (${saved.updated} updated, ${saved.total} total) in ${saved.configPath}.`,
  ];
  if (appliedResult) {
    lines.push(
      `Applied plan ${appliedResult.planHash}: ${appliedResult.filesModified} file(s) written, ${appliedResult.renamesApplied} rename(s) applied.`,
    );
  }
  lines.push("");
  for (const item of next) {
    lines.push(`${s.bold("next:")} ${s.cyan(item.command)}  ${s.dim(`# ${item.why}`)}`);
  }

  return {
    exitCode: EXIT_CODES.SUCCESS,
    envelope: buildSuccessEnvelope(
      "discover",
      {
        possibleMatches: candidates,
        accepted: toAccept,
        saved,
        updatedPlanHash,
        applied: appliedResult,
      },
      next,
      planRes.warnings,
    ),
    humanText: `${lines.join("\n")}\n`,
  };
}

export async function handleOverrideCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { positionals, flags } = ctx.args;
  const s = ctx.styler;
  const sub = positionals[0] ?? "list";
  const configPath = flags.config ?? DEFAULT_CONFIG_PATH;

  if (sub === "list") {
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
      {
        command: 'rebadge override add "<from>" "<to>"',
        why: "add a custom exact match override to rebadge.jsonc",
      },
    ];
    const lines: string[] = [];
    if (resolved.overrides.length === 0) {
      lines.push("No custom overrides configured.");
    } else {
      lines.push(`${s.bold("Configured overrides")} (${resolved.overrides.length}):`);
      for (const ov of resolved.overrides) {
        lines.push(
          `  ${s.bold(sanitizeTerminalText(ov.from))} → ${s.green(sanitizeTerminalText(ov.to))}${ov.reason ? `  ${s.dim(`(${sanitizeTerminalText(ov.reason)})`)}` : ""}`,
        );
      }
    }
    lines.push("");
    for (const item of next) {
      lines.push(`${s.bold("next:")} ${s.cyan(item.command)}  ${s.dim(`# ${item.why}`)}`);
    }
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope(
        "override.list",
        { configPath: resolved.configPath, overrides: resolved.overrides },
        next,
      ),
      humanText: `${lines.join("\n")}\n`,
    };
  }

  if (sub === "add") {
    const fromText = positionals[1];
    const toText = positionals[2];
    if (!fromText || !toText) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: 'Usage: `rebadge override add "<from>" "<to>" [--reason "..."]`.',
        remediation: "Pass both the exact source match string and its replacement string.",
      });
    }
    const saved = await appendConfigOverrides(
      ctx.vfs,
      [{ from: fromText, to: toText, ...(flags.reason ? { reason: flags.reason } : {}) }],
      configPath,
    );
    const next: NextAction[] = [
      { command: "rebadge plan", why: "preview plan with the new override" },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("override.add", saved, next),
      humanText: `Saved override "${sanitizeTerminalText(fromText)}" → "${sanitizeTerminalText(toText)}" in ${saved.configPath} (${saved.total} total).\n`,
    };
  }

  throw new RebadgeError({
    code: "E_USAGE",
    message: `Unknown override subcommand "${sub}".`,
    remediation: 'Use `rebadge override list` or `rebadge override add "<from>" "<to>"`.',
  });
}
