/**
 * Verify stage: leftover scan (I1), protected-span check (I3), collision checks,
 * adapter post-checks, idempotence probe (I2), and opt-in oracle runner (P2.10).
 */
import type { Occurrence } from "@rebadge/core";
import { buildPlan, type BuildPlanOptions, type PlanBuildResult } from "./plan.js";
import type { AdapterCheckResult, ProcessPort, ProcessResult } from "./ports.js";

export interface OracleCommandOutcome {
  readonly command: string;
  readonly result: ProcessResult;
}

export interface VerifyOptions extends BuildPlanOptions {
  readonly proc?: ProcessPort;
  readonly runOracle?: boolean;
  readonly strict?: boolean;
  readonly cwdForProcess?: string;
}

export interface VerifyResult {
  readonly ok: boolean;
  readonly leftovers: readonly Occurrence[];
  readonly openReviewCount: number;
  readonly actionAdvisoryCount: number;
  readonly idempotent: boolean;
  readonly collisionsDetected: number;
  readonly adapterChecks: readonly AdapterCheckResult[];
  readonly oracle: {
    readonly ran: boolean;
    readonly passed: boolean;
    readonly durationMs: number;
    readonly outcomes: readonly OracleCommandOutcome[];
  };
  readonly planResult: PlanBuildResult;
}

/**
 * Split a command string into executable + args without invoking a shell (supports simple quotes).
 */
export function parseSafeCommand(commandLine: string): readonly string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < commandLine.length; i++) {
    const ch = commandLine[i];
    if (ch === undefined) continue;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

/**
 * Verify a repository after rebranding (or inspect readiness).
 */
export async function verifyRepo(options: VerifyOptions): Promise<VerifyResult> {
  const planResult = await buildPlan(options);

  // Leftovers: any remaining occurrence whose policy decision is "rewrite" and replacement differs
  const leftovers = planResult.occurrences.filter(
    (o) => o.decision?.action === "rewrite" && o.matched.replacement !== o.matched.text,
  );

  // Idempotence probe: fresh plan should have 0 file edits and 0 renames
  const idempotent = planResult.plan.files.length === 0 && planResult.plan.renames.length === 0;

  // Run adapter post-checks
  const adapterChecks: AdapterCheckResult[] = [];
  for (const adapter of options.adapters ?? []) {
    if (!adapter.checks) continue;
    const det = await adapter.detect(options.vfs, planResult.inventory.allPaths);
    if (!det) continue;
    const res = await adapter.checks(
      options.vfs,
      planResult.inventory.allPaths,
      planResult.resolvedConfig.from,
      planResult.resolvedConfig.to,
    );
    adapterChecks.push(...res);
  }

  // Opt-in oracle runner
  const oracleOutcomes: OracleCommandOutcome[] = [];
  let oracleRan = false;
  let oraclePassed = true;
  let oracleDurationMs = 0;

  const oracleConfig = planResult.resolvedConfig.config.oracle;
  if (options.runOracle && oracleConfig && oracleConfig.commands.length > 0 && options.proc) {
    oracleRan = true;
    const timeoutMs = oracleConfig.timeoutSec * 1000;
    for (const cmdLine of oracleConfig.commands) {
      const parts = parseSafeCommand(cmdLine);
      const [bin, ...args] = parts;
      if (!bin) continue;
      const res = await options.proc.execFile(bin, args, {
        cwd: options.cwdForProcess ?? options.vfs.root,
        timeoutMs,
      });
      oracleDurationMs += res.durationMs;
      oracleOutcomes.push({ command: cmdLine, result: res });
      if (res.exitCode !== 0 || res.timedOut) {
        oraclePassed = false;
        break;
      }
    }
  }

  const openReviewCount = planResult.openReviewClusters.length;
  const actionAdvisoryCount = planResult.plan.summary.actionAdvisories;
  const adaptersPassed = adapterChecks.every((c) => c.passed);

  const ok =
    leftovers.length === 0 &&
    idempotent &&
    adaptersPassed &&
    oraclePassed &&
    (!options.strict || (openReviewCount === 0 && actionAdvisoryCount === 0));

  return {
    ok,
    leftovers,
    openReviewCount,
    actionAdvisoryCount,
    idempotent,
    collisionsDetected: planResult.collisions.warnings.length,
    adapterChecks,
    oracle: {
      ran: oracleRan,
      passed: oraclePassed,
      durationMs: oracleDurationMs,
      outcomes: oracleOutcomes,
    },
    planResult,
  };
}
