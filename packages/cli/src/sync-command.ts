/**
 * CLI handler for `rebadge sync init|status|run|radar|abort` (Phase 6: P6.01–P6.07).
 */
import { EXIT_CODES, RebadgeError, sanitizeTerminalText } from "@rebadge/core";
import {
  syncAbort,
  syncInit,
  syncRadar,
  syncRun,
  syncStatus,
  type SyncRadarResult,
  type SyncRunResult,
  type SyncState,
  type SyncStatusResult,
} from "@rebadge/engine";
import type { CommandContext, CommandOutput } from "./commands.js";
import { buildSuccessEnvelope, type NextAction, type Styler } from "./output.js";

function formatSyncState(state: SyncState, s: Styler): string {
  const lines = [
    `${s.bold("Upstream sync initialized")}`,
    `  Upstream ref:    ${state.upstreamRef}`,
    `  Snapshot branch: ${state.snapshotBranch}`,
    `  Upstream SHA:    ${state.lastUpstreamSha ?? "(none)"}`,
    `  Snapshot SHA:    ${state.lastSnapshotSha ?? "(none)"}`,
    `  Config hash:     ${state.lastConfigHash ?? "(none)"}`,
  ];
  return `${lines.join("\n")}\n`;
}

function formatSyncStatus(res: SyncStatusResult, next: readonly NextAction[], s: Styler): string {
  const lines = [
    `${s.bold("Upstream Sync Status")}`,
    `  Upstream ref:    ${res.state.upstreamRef}`,
    `  Snapshot branch: ${res.state.snapshotBranch}`,
    `  Last upstream:   ${res.state.lastUpstreamSha?.slice(0, 10) ?? "(not initialized)"}`,
    `  Current upstream:${res.currentUpstreamSha ? ` ${res.currentUpstreamSha.slice(0, 10)}` : " (unresolved)"}`,
    `  Commits behind:  ${res.commitsBehind.length}`,
    `  Config drift:    ${res.configDrift ? s.yellow("yes (re-baseline on next sync)") : s.green("no")}`,
    `  Force-pushed:    ${res.forcePushed ? s.red("YES") : s.green("no")}`,
    `  State source:    ${res.state.source}`,
  ];
  if (res.commitsBehind.length > 0) {
    lines.push("", s.bold("Unmerged upstream commits:"));
    for (const c of res.commitsBehind.slice(0, 10)) {
      lines.push(`  - ${c.sha.slice(0, 8)} ${sanitizeTerminalText(c.subject)}`);
    }
    if (res.commitsBehind.length > 10) {
      lines.push(`  ... +${res.commitsBehind.length - 10} more`);
    }
  }
  if (next.length > 0) {
    lines.push("", s.bold("Next:"));
    for (const a of next) {
      lines.push(`  ${s.cyan(a.command)}  ${s.dim(`# ${a.why}`)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function formatSyncRadar(res: SyncRadarResult, next: readonly NextAction[], s: Styler): string {
  const lines = [
    `${s.bold("Upstream New-Identifier Radar")} (${res.upstreamRef} @ ${res.targetUpstreamSha.slice(0, 8)})`,
    `  New files:          ${res.newFiles.length}`,
    `  Flagged clusters:   ${res.items.length}`,
    `  New advisories:     ${res.newAdvisoryIds.length}`,
    `  Stale decisions:    ${res.staleDecisionCount}`,
  ];
  if (res.items.length > 0) {
    lines.push("", s.bold("Ranked findings:"));
    for (const item of res.items.slice(0, 15)) {
      const tag =
        item.priority === "high"
          ? s.red("[HIGH]")
          : item.priority === "medium"
            ? s.yellow("[MED]")
            : s.dim("[LOW]");
      lines.push(
        `  ${tag} ${item.clusterId} (${item.surface}, ${item.count}x, ${item.action}) — ${sanitizeTerminalText(item.sampleFile)}`,
      );
      if (item.sampleSnippet) {
        lines.push(`        ${s.dim(sanitizeTerminalText(item.sampleSnippet))}`);
      }
    }
  }
  if (next.length > 0) {
    lines.push("", s.bold("Next:"));
    for (const a of next) {
      lines.push(`  ${s.cyan(a.command)}  ${s.dim(`# ${a.why}`)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function formatSyncRun(res: SyncRunResult, next: readonly NextAction[], s: Styler): string {
  const lines = [
    `${s.bold("Upstream Sync Run")}`,
    `  Upstream:       ${res.upstreamRef} (${res.targetUpstreamSha.slice(0, 8)})`,
    `  Snapshot SHA:   ${res.snapshotSha.slice(0, 10)}`,
    ...(res.rebaselineSha ? [`  Re-baseline SHA:${` ${res.rebaselineSha.slice(0, 10)}`}`] : []),
    `  Merged:         ${res.merged ? s.green("yes (clean)") : res.conflictFiles.length > 0 ? s.yellow(`conflicts (${res.conflictFiles.length} file(s))`) : s.dim("no (--snapshot-only)")}`,
    `  Radar findings: ${res.radar.items.length}`,
    `  Fork overlaps:  ${res.forkOverlapFiles.length}`,
  ];
  if (res.conflictHotspots.length > 0) {
    lines.push("", s.bold("Conflict hotspots:"));
    for (const h of res.conflictHotspots) {
      lines.push(`  - [${h.kind}] ${sanitizeTerminalText(h.file)} — ${h.hint}`);
    }
  }
  if (next.length > 0) {
    lines.push("", s.bold("Next:"));
    for (const a of next) {
      lines.push(`  ${s.cyan(a.command)}  ${s.dim(`# ${a.why}`)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export async function handleSyncCommand(ctx: CommandContext): Promise<CommandOutput> {
  const { positionals, flags } = ctx.args;
  const sub = positionals[0] ?? "status";
  const s = ctx.styler;
  const upstreamRef = flags.ref ?? flags.upstream;
  const common = {
    cwd: ctx.cwd,
    vfs: ctx.vfs,
    vcs: ctx.vcs,
    proc: ctx.proc,
    adapters: ctx.adapters,
    reporter: ctx.reporter,
    ...(flags.config ? { configPath: flags.config } : {}),
    ...(upstreamRef ? { upstreamRef } : {}),
    ...(flags.branch ? { snapshotBranch: flags.branch } : {}),
  };

  if (sub === "init") {
    const state = await syncInit({
      ...common,
      allowOpenReview: flags.allowOpen || true,
    });
    const next: NextAction[] = [
      { command: "rebadge sync status", why: "verify upstream sync baseline" },
      { command: "rebadge sync radar", why: "inspect new upstream identifiers before merging" },
    ];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("sync.init", state, next),
      humanText: formatSyncState(state, s),
    };
  }

  if (sub === "status") {
    const res = await syncStatus(common);
    const next: NextAction[] = [];
    if (!res.state.lastUpstreamSha) {
      next.push({
        command: `rebadge sync init --ref ${res.state.upstreamRef}`,
        why: "create the initial rebranded baseline snapshot",
      });
    } else if (res.commitsBehind.length > 0 || res.configDrift) {
      next.push({ command: "rebadge sync radar", why: "preview new upstream identifiers" });
      next.push({ command: "rebadge sync run", why: "rebrand and merge upstream snapshot" });
    }
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("sync.status", res, next),
      humanText: formatSyncStatus(res, next, s),
    };
  }

  if (sub === "radar") {
    const res = await syncRadar(common);
    const next: NextAction[] =
      res.items.length > 0
        ? [
            {
              command: `rebadge decide ${res.items[0]?.clusterId ?? "<clusterId>"} protect`,
              why: "record a decision for a newly surfaced identifier cluster",
            },
            { command: "rebadge sync run", why: "create and merge the rebranded snapshot" },
          ]
        : [{ command: "rebadge sync run", why: "rebrand and merge upstream snapshot" }];
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("sync.radar", res, next),
      humanText: formatSyncRadar(res, next, s),
    };
  }

  if (sub === "run") {
    const res = await syncRun({
      ...common,
      snapshotOnly: flags.snapshotOnly,
      allowDirty: flags.allowDirty,
      allowOpenReview: flags.allowOpen || true,
    });
    const next: NextAction[] =
      res.conflictFiles.length > 0
        ? [
            {
              command: "git status",
              why: "resolve merge conflicts manually (rebadge never auto-resolves)",
            },
            { command: "rebadge verify", why: "verify zero leftovers after resolving conflicts" },
          ]
        : [{ command: "rebadge verify", why: "confirm zero brand leftovers after upstream merge" }];
    return {
      exitCode: res.conflictFiles.length > 0 ? EXIT_CODES.VERIFICATION_FAILED : EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("sync.run", res, next),
      humanText: formatSyncRun(res, next, s),
    };
  }

  if (sub === "abort") {
    const res = await syncAbort({
      ...common,
      deleteSnapshotBranch: flags.deleteBranch,
    });
    return {
      exitCode: EXIT_CODES.SUCCESS,
      envelope: buildSuccessEnvelope("sync.abort", res, []),
      humanText: `Pruned sync worktrees.${res.branchDeleted ? " Deleted snapshot branch." : ""}\n`,
    };
  }

  throw new RebadgeError({
    code: "E_USAGE",
    message: `Unknown \`rebadge sync\` subcommand "${sub}".`,
    remediation: "Use one of: `sync init`, `sync status`, `sync radar`, `sync run`, `sync abort`.",
  });
}
