/**
 * @rebadge/engine — Programmatic rebranding engine API and I/O ports (P2.12).
 */
import type { Cluster, Occurrence, PolicyTraceEntry } from "@rebadge/core";
import type { PlanArtifact, RebadgeConfig } from "@rebadge/presets";
import { applyPlan, type ApplyPlanResult, undoPlan } from "./apply.js";
import { buildPlan, type PlanBuildResult } from "./plan.js";
import type {
  AdapterHook,
  Clock,
  FileSystem,
  ProcessPort,
  RandomPort,
  Reporter,
  Vcs,
} from "./ports.js";
import { GitVcs, NodeProcessPort, NullReporter, RealClock } from "./vcs.js";
import { NodeFileSystem } from "./vfs.js";

export const ENGINE_VERSION = "0.1.0";

export * from "./ports.js";
export * from "./path-safety.js";
export * from "./vfs.js";
export * from "./vcs.js";
export * from "./inventory.js";
export * from "./config.js";
export * from "./advisory-engine.js";
export * from "./plan-artifact.js";
export * from "./plan.js";
export * from "./render.js";
export * from "./apply.js";
export * from "./verify.js";
export * from "./evaluate.js";
export * from "./handoff.js";
export * from "./sync.js";

export interface RebrandOptions {
  readonly cwd: string;
  readonly vfs?: FileSystem;
  readonly vcs?: Vcs;
  readonly proc?: ProcessPort;
  readonly clock?: Clock;
  readonly random?: RandomPort;
  readonly reporter?: Reporter;
  readonly adapters?: readonly AdapterHook[];
  readonly configPath?: string;
  readonly decisionsPath?: string;
  readonly inlineConfig?: RebadgeConfig;
  readonly from?: string;
  readonly to?: string;
  readonly presets?: readonly string[];
  readonly includeUntracked?: boolean;
  readonly apply?: boolean;
  readonly allowOpenReview?: boolean;
  readonly allowDirty?: boolean;
  readonly regenerate?: boolean;
  readonly commit?: boolean;
  readonly commitMessage?: string;
}

export interface RebrandReport {
  readonly plan: PlanArtifact;
  readonly planResult: PlanBuildResult;
  readonly applied?: ApplyPlanResult;
}

/**
 * High-level programmatic entry point: builds a plan and optionally applies it transactionally.
 */
export async function rebrand(options: RebrandOptions): Promise<RebrandReport> {
  const vfs = options.vfs ?? new NodeFileSystem(options.cwd);
  const proc = options.proc ?? new NodeProcessPort();
  const vcs = options.vcs ?? new GitVcs(options.cwd, proc);
  const reporter = options.reporter ?? new NullReporter();
  const clock = options.clock ?? new RealClock();

  const planResult = await buildPlan({
    vfs,
    vcs,
    ...(options.adapters ? { adapters: options.adapters } : {}),
    reporter,
    clock,
    ...(options.configPath ? { configPath: options.configPath } : {}),
    ...(options.decisionsPath ? { decisionsPath: options.decisionsPath } : {}),
    ...(options.inlineConfig ? { inlineConfig: options.inlineConfig } : {}),
    ...(options.includeUntracked !== undefined
      ? { includeUntracked: options.includeUntracked }
      : {}),
    ...(options.from !== undefined || options.to !== undefined || options.presets !== undefined
      ? {
          cliOverrides: {
            ...(options.from !== undefined ? { from: options.from } : {}),
            ...(options.to !== undefined ? { to: options.to } : {}),
            ...(options.presets !== undefined ? { presets: options.presets } : {}),
          },
        }
      : {}),
  });

  if (!options.apply) {
    return { plan: planResult.plan, planResult };
  }

  const applied = await applyPlan(planResult.plan, {
    vfs,
    vcs,
    proc,
    clock,
    ...(options.random ? { random: options.random } : {}),
    reporter,
    ...(options.allowOpenReview !== undefined ? { allowOpenReview: options.allowOpenReview } : {}),
    ...(options.allowDirty !== undefined ? { allowDirty: options.allowDirty } : {}),
    ...(options.regenerate !== undefined ? { regenerate: options.regenerate } : {}),
    ...(options.commit !== undefined ? { commit: options.commit } : {}),
    ...(options.commitMessage !== undefined ? { commitMessage: options.commitMessage } : {}),
    cwdForProcess: options.cwd,
  });

  return { plan: planResult.plan, planResult, applied };
}

export interface ExplainTargetResult {
  readonly target: string;
  readonly kind: "cluster" | "occurrence" | "file" | "not-found";
  readonly cluster?: Cluster;
  readonly occurrences: readonly {
    readonly occurrence: Occurrence;
    readonly winningRuleId: string | null;
    readonly policyTrace: readonly PolicyTraceEntry[];
  }[];
}

/**
 * Explain the provenance & full policy trace for a cluster ID, occurrence ID, or file[:line].
 */
export function explainTarget(planResult: PlanBuildResult, target: string): ExplainTargetResult {
  // 1. Cluster ID (c_...)
  const cluster = planResult.clusters.find((c) => c.id === target);
  if (cluster) {
    const occs = cluster.occurrenceIds
      .map((id) => planResult.occurrenceDetails.get(id))
      .filter((d): d is NonNullable<typeof d> => d !== undefined);
    return { target, kind: "cluster", cluster, occurrences: occs };
  }

  // 2. Occurrence ID (occ_...)
  const occDetail = planResult.occurrenceDetails.get(target);
  if (occDetail) {
    return { target, kind: "occurrence", occurrences: [occDetail] };
  }

  // 3. file or file:line
  const colonIdx = target.lastIndexOf(":");
  const maybeLine = colonIdx > 0 ? Number(target.slice(colonIdx + 1)) : Number.NaN;
  const filePath =
    Number.isInteger(maybeLine) && maybeLine >= 0 ? target.slice(0, colonIdx) : target;
  const lineFilter = Number.isInteger(maybeLine) && maybeLine >= 0 ? maybeLine : null;

  const matched = [...planResult.occurrenceDetails.values()].filter(
    (d) =>
      d.occurrence.where.file === filePath &&
      (lineFilter === null || d.occurrence.where.line === lineFilter),
  );
  if (matched.length > 0) {
    return { target, kind: "file", occurrences: matched };
  }

  return { target, kind: "not-found", occurrences: [] };
}

export { undoPlan };
