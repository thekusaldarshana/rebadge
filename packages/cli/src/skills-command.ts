/**
 * CLI handler for `rebadge skills [install|uninstall|status]` command.
 */
import { EXIT_CODES, RebadgeError } from "@rebadge/core";
import type { CommandContext, CommandOutput } from "./commands.js";
import { buildSuccessEnvelope, type NextAction } from "./output.js";
import {
  getRebadgeSkillsStatus,
  installRebadgeSkills,
  KNOWN_SKILL_AGENTS,
  uninstallRebadgeSkills,
  type SkillScope,
} from "./skills-installer.js";

function resolveScope(ctx: CommandContext): SkillScope {
  if (ctx.args.flags.project && ctx.args.flags.global) {
    throw new RebadgeError({
      code: "E_USAGE",
      message: "Pass either `--global` or `--project`, not both.",
      remediation: "Use `rebadge skills install --global` or `rebadge skills install --project`.",
    });
  }
  return ctx.args.flags.project ? "project" : "global";
}

function validateAgents(agents: readonly string[] | undefined): void {
  if (!agents || agents.length === 0) return;
  const known = new Set<string>(KNOWN_SKILL_AGENTS.map((a) => a.id));
  for (const raw of agents) {
    const normalized = raw.trim().toLowerCase();
    if (normalized === "*") continue;
    if (!known.has(normalized)) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: `Unknown agent "${raw}".`,
        remediation: `Valid agents: ${KNOWN_SKILL_AGENTS.map((a) => a.id).join(", ")}, or "*" for all.`,
      });
    }
  }
}

export function handleSkillsCommand(ctx: CommandContext): CommandOutput {
  const { positionals, flags } = ctx.args;
  const sub = positionals[0] ?? "status";
  const scope = resolveScope(ctx);
  const s = ctx.styler;

  if (sub === "install") {
    validateAgents(flags.agents);
    const result = installRebadgeSkills({
      scope,
      cwd: ctx.cwd,
      ...(flags.agents ? { agents: flags.agents } : {}),
      ...(flags.copy ? { copy: true } : {}),
    });

    const lines = [
      `${s.green("Installed rebadge agent skill")} (${result.scope})`,
      `  Canonical: ${result.canonicalDir} (${result.filesInstalled.length} files)`,
    ];
    if (result.agents.length > 0) {
      lines.push("  Linked agents:");
      for (const a of result.agents) {
        lines.push(`    - ${a.agent}: ${a.path} (${a.method})`);
      }
    } else {
      lines.push("  Linked agents: none auto-detected (universal .agents/skills installed)");
    }
    const next: NextAction[] = [
      { command: "rebadge skills status", why: "verify skill locations across agents" },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("skills.install", result, next),
      humanText: `${lines.join("\n")}\n`,
    };
  }

  if (sub === "uninstall" || sub === "remove") {
    const result = uninstallRebadgeSkills({ scope, cwd: ctx.cwd });
    const lines =
      result.removed.length > 0
        ? [
            `${s.yellow("Removed rebadge agent skill")} (${result.scope})`,
            ...result.removed.map((p) => `  - ${p}`),
          ]
        : [`No rebadge agent skill found for scope "${result.scope}".`];
    const next: NextAction[] = [
      { command: "rebadge skills install", why: "re-install the rebadge agent skill" },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("skills.uninstall", result, next),
      humanText: `${lines.join("\n")}\n`,
    };
  }

  if (sub === "status" || sub === "list") {
    const status = getRebadgeSkillsStatus({ scope, cwd: ctx.cwd });
    const lines = [
      `${s.bold("rebadge agent skill status")} (${status.scope})`,
      `  Bundled source: ${status.sourceDir ?? "(not found)"}`,
      `  Canonical:      ${status.canonical.installed ? s.green("installed") : s.yellow("not installed")}  ${status.canonical.path}`,
    ];
    for (const a of status.agents) {
      if (!a.detected && !a.installed) continue;
      const badge = a.installed ? s.green("installed") : s.yellow("not linked");
      lines.push(`  ${a.id.padEnd(14)} ${badge}  ${a.path}`);
    }
    const next: NextAction[] = status.canonical.installed
      ? []
      : [{ command: `rebadge skills install --${scope}`, why: "install the rebadge agent skill" }];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("skills.status", status, next),
      humanText: `${lines.join("\n")}\n`,
    };
  }

  throw new RebadgeError({
    code: "E_USAGE",
    message: `Unknown skills subcommand "${sub}".`,
    remediation:
      "Use `rebadge skills install`, `rebadge skills status`, or `rebadge skills uninstall`.",
  });
}
