/**
 * ADR-0004 Plan Artifact contract helpers: deterministic hash calculation,
 * cryptographic integrity verification, canonical serialization, loading, and drift checking.
 */
import { canonicalJson, RebadgeError, sha256Hex } from "@rebadge/core";
import { PlanArtifactSchema, type PlanArtifact } from "@rebadge/presets";
import type { FileSystem } from "./ports.js";

export type HashablePlanInput = Omit<PlanArtifact, "planHash">;

export interface FileDriftEntry {
  readonly path: string;
  readonly expectedHash: string;
  readonly actualHash: string;
}

export interface PlanDriftReport {
  readonly ok: boolean;
  readonly missingFiles: readonly string[];
  readonly changedFiles: readonly FileDriftEntry[];
  readonly missingRenames: readonly string[];
}

/**
 * Compute the deterministic 16-hex-character canonical planHash for a PlanArtifact body.
 * Excludes volatile VCS status (`head`, `dirty`) while hashing config, decisions, presets,
 * tree hash, edits, renames, regenerate steps, review clusters, advisories, and summary.
 */
export function computePlanHash(plan: HashablePlanInput): string {
  const hashablePayload = {
    schemaVersion: plan.schemaVersion,
    toolVersion: plan.toolVersion,
    inputs: {
      configHash: plan.inputs.configHash,
      decisionsHash: plan.inputs.decisionsHash,
      presetHashes: plan.inputs.presetHashes,
      treeHash: plan.inputs.treeHash,
    },
    files: plan.files,
    renames: plan.renames,
    regenerate: plan.regenerate,
    review: plan.review,
    advisories: plan.advisories,
    summary: plan.summary,
  };
  return sha256Hex(canonicalJson(hashablePayload)).slice(0, 16);
}

/**
 * Verify that a PlanArtifact's `planHash` matches its canonical payload (ADR-0004).
 * Rejects tampered or corrupted plan artifacts before applying.
 */
export function verifyPlanIntegrity(plan: PlanArtifact): void {
  const expected = computePlanHash(plan);
  if (plan.planHash !== expected) {
    throw new RebadgeError({
      code: "E_PLAN_INVALID",
      message: `Plan artifact integrity check failed: recorded planHash "${plan.planHash}" does not match canonical hash "${expected}".`,
      remediation:
        "Do not hand-edit plan artifacts. Re-run `rebadge plan --out <file>` to generate a fresh hash-anchored plan.",
    });
  }
}

function canonicalSortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalSortKeys);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalSortKeys(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Serialize a PlanArtifact as deterministic pretty-printed canonical JSON (sorted keys).
 */
export function serializePlanArtifact(plan: PlanArtifact): string {
  return `${JSON.stringify(canonicalSortKeys(plan), null, 2)}\n`;
}

/**
 * Load, schema-validate, and hash-verify a saved PlanArtifact JSON file from `vfs`.
 */
export async function loadPlanArtifact(vfs: FileSystem, planPath: string): Promise<PlanArtifact> {
  if (!(await vfs.exists(planPath))) {
    throw new RebadgeError({
      code: "E_PLAN_NOT_FOUND",
      message: `Plan file "${planPath}" does not exist.`,
      remediation: "Run `rebadge plan --out rebadge.plan.json` first.",
    });
  }

  let parsedRaw: unknown;
  try {
    const text = new TextDecoder().decode(await vfs.readBytes(planPath));
    parsedRaw = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new RebadgeError({
      code: "E_PLAN_INVALID",
      message: `Plan file "${planPath}" is not valid JSON: ${detail}`,
      remediation: "Re-run `rebadge plan --out rebadge.plan.json` to regenerate a valid plan.",
    });
  }

  const parsed = PlanArtifactSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    throw new RebadgeError({
      code: "E_PLAN_INVALID",
      message: `Plan file "${planPath}" failed schema validation: ${parsed.error.issues[0]?.message ?? "invalid schema"}`,
      remediation: "Re-run `rebadge plan --out rebadge.plan.json` to regenerate a valid plan.",
    });
  }

  verifyPlanIntegrity(parsed.data);
  return parsed.data;
}

/**
 * Check whether any files or rename sources referenced by a PlanArtifact have drifted on disk.
 */
export async function checkPlanDrift(
  plan: PlanArtifact,
  vfs: FileSystem,
): Promise<PlanDriftReport> {
  const missingFiles: string[] = [];
  const changedFiles: FileDriftEntry[] = [];
  const missingRenames: string[] = [];

  for (const fileChange of plan.files) {
    if (!(await vfs.exists(fileChange.path))) {
      missingFiles.push(fileChange.path);
      continue;
    }
    const currentHash = sha256Hex(await vfs.readBytes(fileChange.path));
    if (currentHash !== fileChange.contentHash) {
      changedFiles.push({
        path: fileChange.path,
        expectedHash: fileChange.contentHash,
        actualHash: currentHash,
      });
    }
  }

  for (const r of plan.renames) {
    if (!(await vfs.exists(r.from))) {
      missingRenames.push(r.from);
    }
  }

  return {
    ok: missingFiles.length === 0 && changedFiles.length === 0 && missingRenames.length === 0,
    missingFiles,
    changedFiles,
    missingRenames,
  };
}
