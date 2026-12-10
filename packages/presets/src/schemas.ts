/**
 * Single source of truth Zod v4 schemas for rebadge config, decisions, presets,
 * plan artifacts, advisories, scorecards, and JSON CLI contracts (P3.01, P7.01).
 * JSON Schemas are generated directly via Zod v4 `z.toJSONSchema()`.
 */
import { z } from "zod";

export const SCHEMA_VERSION = "1";

export const NameInputSchema = z.union([
  z.string().min(1),
  z
    .object({
      words: z.array(z.string().min(1)).min(1),
      display: z.string().min(1).optional(),
      joined: z.string().min(1).optional(),
      extras: z.record(z.string(), z.string()).optional(),
    })
    .strict(),
]);

export const BrandSpecInputSchema = z
  .object({
    name: NameInputSchema,
    aliases: z.array(NameInputSchema).optional(),
    extras: z.record(z.string(), z.string()).optional(),
    joinedPolicy: z.enum(["word-boundary", "explicit-only"]).optional(),
  })
  .strict();

export const ExactOverrideSchema = z
  .object({
    from: z.string().min(1),
    to: z.string().min(1),
    reason: z.string().optional(),
  })
  .strict();

export const ProtectEntrySchema = z
  .object({
    text: z.string().min(1).optional(),
    textRegex: z.string().min(1).optional(),
    lineContains: z.string().min(1).optional(),
    lineRegex: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
    reason: z.string().min(1),
  })
  .strict()
  .refine(
    (v) =>
      v.text !== undefined ||
      v.textRegex !== undefined ||
      v.lineContains !== undefined ||
      v.lineRegex !== undefined ||
      v.path !== undefined,
    {
      message:
        "Protect entry must specify at least one selector (text, textRegex, lineContains, lineRegex, or path).",
    },
  );

export const PolicyRuleConfigSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().optional(),
    when: z
      .object({
        paths: z.array(z.string().min(1)).optional(),
        fileKinds: z
          .array(
            z.enum([
              "code",
              "markup",
              "config",
              "markdown",
              "shell",
              "text",
              "binary",
              "lockfile",
              "generated",
              "unknown",
            ]),
          )
          .optional(),
        surfaces: z.array(z.string().min(1)).optional(),
        roles: z
          .array(
            z.enum([
              "identifier",
              "string-literal",
              "comment",
              "prose",
              "url-host",
              "url-path",
              "email",
              "package-spec",
              "path-segment",
              "key",
              "value",
              "import-specifier",
              "unknown",
            ]),
          )
          .optional(),
        text: z.string().optional(),
        textRegex: z.string().optional(),
        lineContains: z.string().optional(),
        lineRegex: z.string().optional(),
        nameRefs: z.array(z.string()).optional(),
        referenceLike: z.boolean().optional(),
      })
      .strict(),
    then: z
      .object({
        action: z.enum(["rewrite", "protect", "review"]),
        reason: z.string().optional(),
      })
      .strict(),
    explicitPriority: z.number().int().optional(),
  })
  .strict();

export const RebadgeConfigSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1),
    from: BrandSpecInputSchema,
    to: BrandSpecInputSchema,
    presets: z.array(z.string().min(1)).default(["oss-attribution"]),
    localPresets: z.array(z.string().min(1)).optional(),
    overrides: z.array(ExactOverrideSchema).optional(),
    protect: z.array(ProtectEntrySchema).optional(),
    rules: z.array(PolicyRuleConfigSchema).optional(),
    paths: z
      .object({
        include: z.array(z.string().min(1)).optional(),
        exclude: z.array(z.string().min(1)).optional(),
        includeUntracked: z.boolean().optional(),
      })
      .strict()
      .optional(),
    upstream: z
      .object({
        remote: z.string().min(1),
        branch: z.string().min(1),
        mergeDriver: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    oracle: z
      .object({
        commands: z.array(z.string().min(1)),
        timeoutSec: z.number().int().positive().max(3600).default(300),
      })
      .strict()
      .optional(),
    limits: z
      .object({
        maxFileBytes: z.number().int().positive().default(5_000_000),
        maxTotalBytes: z.number().int().positive().default(200_000_000),
        maxOccurrencesPerFile: z.number().int().positive().default(50_000),
      })
      .strict()
      .optional(),
  })
  .strict();

export type RebadgeConfig = z.infer<typeof RebadgeConfigSchema>;

export const RecordedDecisionSchema = z
  .object({
    cluster: z.string().min(1).optional(),
    match: z
      .object({
        surface: z.string().min(1).optional(),
        pattern: z.string().min(1).optional(),
        text: z.string().min(1).optional(),
        path: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    action: z.enum(["rewrite", "protect"]),
    reason: z.string().min(1),
    by: z.string().min(1),
    evidence: z.string().optional(),
  })
  .strict();

export const AdvisoryAckSchema = z
  .object({
    advisoryId: z.string().min(1),
    reason: z.string().min(1),
    by: z.string().min(1),
  })
  .strict();

export const DecisionsFileSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1),
    decisions: z.array(RecordedDecisionSchema).default([]),
    acknowledgements: z.array(AdvisoryAckSchema).default([]),
  })
  .strict();

export type DecisionsFile = z.infer<typeof DecisionsFileSchema>;

export const AdvisoryRemediationSchema = z
  .object({
    step: z.string().min(1),
    command: z.string().optional(),
    snippet: z.string().optional(),
    docs: z.string().optional(),
  })
  .strict();

export const AdvisoryEvidenceSchema = z
  .object({
    file: z.string(),
    line: z.number().int().nonnegative(),
    snippet: z.string(),
    occurrenceIds: z.array(z.string()),
  })
  .strict();

export const AdvisorySchema = z
  .object({
    id: z.string().min(1),
    severity: z.enum(["info", "warn", "action"]),
    needsHuman: z.boolean(),
    title: z.string().min(1),
    summary: z.string().min(1),
    why: z.string().min(1),
    evidence: z.array(AdvisoryEvidenceSchema),
    remediation: z.array(AdvisoryRemediationSchema),
    autofix: z.enum(["none", "snippet", "plan-edit"]),
    status: z.enum(["open", "acknowledged"]),
    acknowledgedReason: z.string().optional(),
    acknowledgedBy: z.string().optional(),
  })
  .strict();

export type Advisory = z.infer<typeof AdvisorySchema>;

export const PlanEditSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    replacement: z.string(),
    occurrenceId: z.string().min(1),
  })
  .strict();

export const PlanFileChangeSchema = z
  .object({
    path: z.string().min(1),
    contentHash: z.string().min(1),
    edits: z.array(PlanEditSchema),
  })
  .strict();

export const PlanRenameSchema = z
  .object({
    from: z.string().min(1),
    to: z.string().min(1),
    kind: z.enum(["file", "dir"]),
    occurrenceIds: z.array(z.string()),
  })
  .strict();

export const RegenerateStepSchema = z
  .object({
    path: z.string().min(1),
    command: z.string().min(1),
    args: z.array(z.string()),
    reason: z.string().min(1),
  })
  .strict();

export type RegenerateStep = z.infer<typeof RegenerateStepSchema>;

export const PlanArtifactSchema = z
  .object({
    schemaVersion: z.literal("1"),
    toolVersion: z.string().min(1),
    inputs: z
      .object({
        configHash: z.string().min(1),
        decisionsHash: z.string().min(1),
        presetHashes: z.record(z.string(), z.string()),
        treeHash: z.string().min(1),
        vcs: z
          .object({
            head: z.string().nullable(),
            dirty: z.boolean(),
          })
          .strict(),
      })
      .strict(),
    files: z.array(PlanFileChangeSchema),
    renames: z.array(PlanRenameSchema),
    regenerate: z.array(RegenerateStepSchema),
    review: z.array(z.string()),
    advisories: z.array(AdvisorySchema),
    summary: z
      .object({
        filesScanned: z.number().int().nonnegative(),
        filesChanged: z.number().int().nonnegative(),
        renames: z.number().int().nonnegative(),
        occurrencesTotal: z.number().int().nonnegative(),
        rewrites: z.number().int().nonnegative(),
        protected: z.number().int().nonnegative(),
        review: z.number().int().nonnegative(),
        reviewClusters: z.number().int().nonnegative(),
        actionAdvisories: z.number().int().nonnegative(),
        bySurface: z.record(z.string(), z.number().int().nonnegative()),
      })
      .strict(),
    planHash: z.string().min(1),
  })
  .strict();

export type PlanArtifact = z.infer<typeof PlanArtifactSchema>;

export const JsonNextActionSchema = z
  .object({
    command: z.string().min(1),
    why: z.string().min(1),
  })
  .strict();

export const JsonEnvelopeSchema = z
  .object({
    schemaVersion: z.literal("1"),
    tool: z
      .object({
        name: z.literal("rebadge"),
        version: z.string().min(1),
      })
      .strict(),
    ok: z.boolean(),
    kind: z.string().min(1),
    data: z.unknown(),
    next: z.array(JsonNextActionSchema),
    warnings: z.array(z.string()),
    error: z
      .object({
        code: z.string(),
        message: z.string(),
        remediation: z.string(),
        retryable: z.boolean(),
        docsAnchor: z.string(),
      })
      .nullable(),
  })
  .strict();

export type JsonEnvelope<T = unknown> = Omit<z.infer<typeof JsonEnvelopeSchema>, "data"> & {
  readonly data: T;
};

export const ScorecardSchema = z
  .object({
    schemaVersion: z.literal("1"),
    project: z.string().min(1),
    toolVersion: z.string().min(1),
    treeHash: z.string().min(1),
    invariants: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          passed: z.boolean(),
          detail: z.string(),
        })
        .strict(),
    ),
    metrics: z
      .object({
        filesScanned: z.number().int().nonnegative(),
        occurrencesTotal: z.number().int().nonnegative(),
        rewrites: z.number().int().nonnegative(),
        protected: z.number().int().nonnegative(),
        reviewItems: z.number().int().nonnegative(),
        reviewPer1k: z.number().nonnegative(),
        autoDecidedPct: z.number().min(0).max(100),
        leftovers: z.number().int().nonnegative(),
        advisoriesBySeverity: z.record(z.string(), z.number().int().nonnegative()),
        wallTimeMs: z.number().nonnegative(),
        peakRssMb: z.number().nonnegative(),
      })
      .strict(),
    oracle: z
      .object({
        ran: z.boolean(),
        passed: z.boolean(),
        durationMs: z.number().nonnegative(),
        commands: z.array(z.string()),
      })
      .strict(),
  })
  .strict();

export type Scorecard = z.infer<typeof ScorecardSchema>;

export type NamedSchemaKey = "config" | "decisions" | "plan" | "report" | "advisory" | "scorecard";

/**
 * Generate a draft-2020-12 JSON Schema directly from the single-source Zod schemas.
 */
export function getJsonSchema(name: NamedSchemaKey): Record<string, unknown> {
  const schemaMap: Record<NamedSchemaKey, z.ZodType> = {
    config: RebadgeConfigSchema,
    decisions: DecisionsFileSchema,
    plan: PlanArtifactSchema,
    report: JsonEnvelopeSchema,
    advisory: AdvisorySchema,
    scorecard: ScorecardSchema,
  };
  return z.toJSONSchema(schemaMap[name]) as Record<string, unknown>;
}
