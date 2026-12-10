/**
 * Config & decisions JSONC loader, writer (preserving comments via jsonc-parser),
 * layered resolution with provenance, and automatic old-brand detection (P3.02, P3.04, P3.06).
 */
import {
  applyEdits,
  modify,
  parse as parseJsonc,
  printParseErrorCode,
  type ParseError,
} from "jsonc-parser";
import {
  canonicalJson,
  normalizeBrandSpec,
  RebadgeError,
  sha256Hex,
  type BrandSpec,
  type BrandSpecInput,
  type ExactOverride,
  type PolicyRule,
  type RecordedDecision,
} from "@rebadge/core";
import {
  DecisionsFileSchema,
  RebadgeConfigSchema,
  resolvePresets,
  type DecisionsFile,
  type PresetBundle,
  type RebadgeConfig,
  type ResolvedPresetData,
} from "@rebadge/presets";
import { decodeBytes } from "./inventory.js";
import type { FileSystem } from "./ports.js";

export const DEFAULT_CONFIG_PATH = "rebadge.jsonc";
export const DEFAULT_DECISIONS_PATH = ".rebadge/decisions.jsonc";

export interface ResolvedConfig {
  readonly config: RebadgeConfig;
  readonly configPath: string | null;
  readonly configHash: string;
  readonly from: BrandSpec;
  readonly to: BrandSpec;
  readonly overrides: readonly ExactOverride[];
  readonly presetData: ResolvedPresetData;
  readonly policyRules: readonly PolicyRule[];
  readonly decisions: DecisionsFile;
  readonly decisionsPath: string;
  readonly decisionsHash: string;
  readonly recordedDecisions: readonly RecordedDecision[];
  readonly warnings: readonly string[];
}

export interface LoadConfigOptions {
  readonly vfs: FileSystem;
  readonly configPath?: string;
  readonly decisionsPath?: string;
  readonly inlineConfig?: RebadgeConfig;
  readonly cliOverrides?: {
    readonly from?: string;
    readonly to?: string;
    readonly presets?: readonly string[];
  };
}

function parseJsoncStrict(raw: string, fileLabel: string): unknown {
  const errors: ParseError[] = [];
  const parsed = parseJsonc(raw, errors, {
    allowTrailingComma: true,
    disallowComments: false,
  });
  const first = errors[0];
  if (first) {
    throw new RebadgeError({
      code: "E_CONFIG_INVALID",
      message: `Invalid JSONC syntax in ${fileLabel}: ${printParseErrorCode(first.error)} at offset ${first.offset}.`,
      remediation: `Fix the JSONC syntax error in ${fileLabel} and re-run.`,
      meta: { file: fileLabel, offset: first.offset },
    });
  }
  return parsed;
}

/**
 * Compile user `protect` shorthands and `rules` from RebadgeConfig into core PolicyRules.
 */
export function buildUserPolicyRules(config: RebadgeConfig): readonly PolicyRule[] {
  const rules: PolicyRule[] = [];

  if (config.protect) {
    config.protect.forEach((entry, idx) => {
      rules.push({
        id: `user.protect.${idx + 1}`,
        description: entry.reason,
        source: { kind: "policy-rule", ref: `config:protect[${idx}]` },
        when: {
          ...(entry.path ? { paths: [entry.path] } : {}),
          ...(entry.text !== undefined ? { text: entry.text } : {}),
          ...(entry.textRegex !== undefined ? { textRegex: entry.textRegex } : {}),
          ...(entry.lineContains !== undefined ? { lineContains: entry.lineContains } : {}),
          ...(entry.lineRegex !== undefined ? { lineRegex: entry.lineRegex } : {}),
        },
        then: {
          action: "protect",
          reason: entry.reason,
        },
        explicitPriority: 500,
      });
    });
  }

  if (config.rules) {
    for (const r of config.rules) {
      rules.push({
        id: r.id,
        ...(r.description !== undefined ? { description: r.description } : {}),
        source: { kind: "policy-rule", ref: `config:rules:${r.id}` },
        when: {
          ...(r.when.paths ? { paths: r.when.paths } : {}),
          ...(r.when.fileKinds ? { fileKinds: r.when.fileKinds } : {}),
          ...(r.when.surfaces ? { surfaces: r.when.surfaces } : {}),
          ...(r.when.roles ? { roles: r.when.roles } : {}),
          ...(r.when.text !== undefined ? { text: r.when.text } : {}),
          ...(r.when.textRegex !== undefined ? { textRegex: r.when.textRegex } : {}),
          ...(r.when.lineContains !== undefined ? { lineContains: r.when.lineContains } : {}),
          ...(r.when.lineRegex !== undefined ? { lineRegex: r.when.lineRegex } : {}),
          ...(r.when.nameRefs ? { nameRefs: r.when.nameRefs } : {}),
          ...(r.when.referenceLike !== undefined ? { referenceLike: r.when.referenceLike } : {}),
        },
        then: {
          action: r.then.action,
          ...(r.then.reason !== undefined ? { reason: r.then.reason } : {}),
        },
        ...(r.explicitPriority !== undefined ? { explicitPriority: r.explicitPriority } : {}),
      });
    }
  }

  return rules;
}

/**
 * Load and validate rebadge.jsonc + .rebadge/decisions.jsonc + presets.
 */
export async function loadResolvedConfig(options: LoadConfigOptions): Promise<ResolvedConfig> {
  const { vfs } = options;
  const warnings: string[] = [];
  const configPath = options.configPath ?? DEFAULT_CONFIG_PATH;
  const decisionsPath = options.decisionsPath ?? DEFAULT_DECISIONS_PATH;

  let rawConfigObj: unknown;
  let loadedConfigPath: string | null = null;

  if (options.inlineConfig) {
    rawConfigObj = options.inlineConfig;
  } else if (await vfs.exists(configPath)) {
    const bytes = await vfs.readBytes(configPath);
    const decoded = decodeBytes(bytes);
    if (decoded.text === undefined) {
      throw new RebadgeError({
        code: "E_CONFIG_INVALID",
        message: `Config file "${configPath}" is not valid UTF-8 text.`,
        remediation: `Save "${configPath}" as UTF-8 JSONC.`,
      });
    }
    rawConfigObj = parseJsoncStrict(decoded.text, configPath);
    loadedConfigPath = configPath;
  } else if (options.cliOverrides?.from && options.cliOverrides?.to) {
    rawConfigObj = {
      version: 1,
      from: { name: options.cliOverrides.from },
      to: { name: options.cliOverrides.to },
      presets: options.cliOverrides.presets
        ? [...options.cliOverrides.presets]
        : ["oss-attribution"],
    };
  } else {
    throw new RebadgeError({
      code: "E_CONFIG_NOT_FOUND",
      message: `Configuration file "${configPath}" was not found.`,
      remediation:
        'Run `rebadge init --from "<Old>" --to "<New>"` or pass `--from` and `--to` directly.',
    });
  }

  const parsedConfig = RebadgeConfigSchema.safeParse(rawConfigObj);
  if (!parsedConfig.success) {
    const issues = parsedConfig.error.issues
      .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("; ");
    throw new RebadgeError({
      code: "E_CONFIG_INVALID",
      message: `Invalid rebadge configuration: ${issues}`,
      remediation: "Check rebadge.jsonc against `rebadge schema config`.",
    });
  }

  let config = parsedConfig.data;
  if (options.cliOverrides?.from !== undefined) {
    config = { ...config, from: { name: options.cliOverrides.from } };
  }
  if (options.cliOverrides?.to !== undefined) {
    config = { ...config, to: { name: options.cliOverrides.to } };
  }
  if (options.cliOverrides?.presets && options.cliOverrides.presets.length > 0) {
    config = { ...config, presets: [...options.cliOverrides.presets] };
  }

  // Load optional local presets (JSON/JSONC files only — never JS code execution)
  const localPresets: PresetBundle[] = [];
  for (const localPath of config.localPresets ?? []) {
    if (!(await vfs.exists(localPath))) {
      throw new RebadgeError({
        code: "E_PRESET_NOT_FOUND",
        message: `Local preset file "${localPath}" not found.`,
        remediation: "Ensure all paths in `localPresets` exist inside the repository.",
      });
    }
    const bytes = await vfs.readBytes(localPath);
    const decoded = decodeBytes(bytes);
    if (!decoded.text) {
      throw new RebadgeError({
        code: "E_CONFIG_INVALID",
        message: `Local preset "${localPath}" is not readable UTF-8 text.`,
        remediation: "Provide local presets as UTF-8 JSON/JSONC files.",
      });
    }
    const obj = parseJsoncStrict(decoded.text, localPath);
    if (!obj || typeof obj !== "object" || !("id" in obj) || typeof obj.id !== "string") {
      throw new RebadgeError({
        code: "E_CONFIG_INVALID",
        message: `Local preset "${localPath}" must be a JSON object with a string "id".`,
        remediation: "Add an `id` field to the local preset JSON file.",
      });
    }
    localPresets.push(obj as PresetBundle);
  }

  const presetData = resolvePresets(config.presets, localPresets);
  const from = normalizeBrandSpec(config.from as BrandSpecInput);
  const to = normalizeBrandSpec(config.to as BrandSpecInput);

  // Load decisions file if present
  let decisions: DecisionsFile = { version: 1, decisions: [], acknowledgements: [] };
  if (await vfs.exists(decisionsPath)) {
    const bytes = await vfs.readBytes(decisionsPath);
    const decoded = decodeBytes(bytes);
    if (decoded.text) {
      const parsedDec = DecisionsFileSchema.safeParse(
        parseJsoncStrict(decoded.text, decisionsPath),
      );
      if (!parsedDec.success) {
        const issues = parsedDec.error.issues
          .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
          .join("; ");
        throw new RebadgeError({
          code: "E_CONFIG_INVALID",
          message: `Invalid decisions file "${decisionsPath}": ${issues}`,
          remediation: `Fix "${decisionsPath}" against \`rebadge schema decisions\`.`,
        });
      }
      decisions = parsedDec.data;
    }
  }

  const userPolicyRules = buildUserPolicyRules(config);
  const policyRules: PolicyRule[] = [...presetData.policyRules, ...userPolicyRules];
  const overrides: ExactOverride[] = (config.overrides ?? []).map((o) => ({
    from: o.from,
    to: o.to,
    ...(o.reason !== undefined ? { reason: o.reason } : {}),
  }));

  const recordedDecisions: RecordedDecision[] = decisions.decisions.map((d) => ({
    ...(d.cluster !== undefined ? { cluster: d.cluster } : {}),
    ...(d.match !== undefined
      ? {
          match: {
            ...(d.match.surface !== undefined ? { surface: d.match.surface } : {}),
            ...(d.match.pattern !== undefined ? { pattern: d.match.pattern } : {}),
            ...(d.match.text !== undefined ? { text: d.match.text } : {}),
            ...(d.match.path !== undefined ? { path: d.match.path } : {}),
          },
        }
      : {}),
    action: d.action,
    reason: d.reason,
    by: d.by,
    ...(d.evidence !== undefined ? { evidence: d.evidence } : {}),
  }));

  return {
    config,
    configPath: loadedConfigPath,
    configHash: sha256Hex(canonicalJson(config)).slice(0, 16),
    from,
    to,
    overrides,
    presetData,
    policyRules,
    decisions,
    decisionsPath,
    decisionsHash: sha256Hex(canonicalJson(decisions)).slice(0, 16),
    recordedDecisions,
    warnings,
  };
}

/**
 * Append or update a recorded decision in `.rebadge/decisions.jsonc` while preserving comments.
 */
export async function appendRecordedDecision(
  vfs: FileSystem,
  decision: {
    readonly cluster?: string;
    readonly match?: {
      readonly surface?: string;
      readonly pattern?: string;
      readonly text?: string;
      readonly path?: string;
    };
    readonly action: "rewrite" | "protect";
    readonly reason: string;
    readonly by: string;
    readonly evidence?: string;
  },
  decisionsPath = DEFAULT_DECISIONS_PATH,
): Promise<DecisionsFile> {
  let raw =
    '{\n  // Recorded rebadge review decisions (durable across re-runs)\n  "version": 1,\n  "decisions": [],\n  "acknowledgements": []\n}\n';
  let current: DecisionsFile = { version: 1, decisions: [], acknowledgements: [] };

  if (await vfs.exists(decisionsPath)) {
    const bytes = await vfs.readBytes(decisionsPath);
    const decoded = decodeBytes(bytes);
    if (decoded.text) {
      raw = decoded.text;
      const parsed = DecisionsFileSchema.parse(parseJsoncStrict(raw, decisionsPath));
      current = parsed;
    }
  }

  // Replace existing decision for the same cluster if present, else append
  const existingIdx = decision.cluster
    ? current.decisions.findIndex((d) => d.cluster === decision.cluster)
    : -1;

  const updatedList = [...current.decisions];
  if (existingIdx >= 0) {
    updatedList[existingIdx] = decision;
  } else {
    updatedList.push(decision);
  }

  const edits = modify(raw, ["decisions"], updatedList, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
  });
  const nextText = applyEdits(raw, edits);
  await vfs.writeBytesAtomic(
    decisionsPath,
    new TextEncoder().encode(nextText.endsWith("\n") ? nextText : `${nextText}\n`),
  );

  return {
    ...current,
    decisions: updatedList,
  };
}

/**
 * Record an advisory acknowledgement in `.rebadge/decisions.jsonc` preserving comments.
 */
export async function appendAdvisoryAcknowledgement(
  vfs: FileSystem,
  ack: { readonly advisoryId: string; readonly reason: string; readonly by: string },
  decisionsPath = DEFAULT_DECISIONS_PATH,
): Promise<DecisionsFile> {
  let raw =
    '{\n  // Recorded rebadge review decisions (durable across re-runs)\n  "version": 1,\n  "decisions": [],\n  "acknowledgements": []\n}\n';
  let current: DecisionsFile = { version: 1, decisions: [], acknowledgements: [] };

  if (await vfs.exists(decisionsPath)) {
    const bytes = await vfs.readBytes(decisionsPath);
    const decoded = decodeBytes(bytes);
    if (decoded.text) {
      raw = decoded.text;
      current = DecisionsFileSchema.parse(parseJsoncStrict(raw, decisionsPath));
    }
  }

  const existingIdx = current.acknowledgements.findIndex((a) => a.advisoryId === ack.advisoryId);
  const updatedAcks = [...current.acknowledgements];
  if (existingIdx >= 0) {
    updatedAcks[existingIdx] = ack;
  } else {
    updatedAcks.push(ack);
  }

  const edits = modify(raw, ["acknowledgements"], updatedAcks, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
  });
  const nextText = applyEdits(raw, edits);
  await vfs.writeBytesAtomic(
    decisionsPath,
    new TextEncoder().encode(nextText.endsWith("\n") ? nextText : `${nextText}\n`),
  );

  return {
    ...current,
    acknowledgements: updatedAcks,
  };
}

export interface AppendOverridesResult {
  readonly configPath: string;
  readonly added: number;
  readonly updated: number;
  readonly total: number;
  readonly overrides: readonly ExactOverride[];
}

/**
 * Append or update exact match overrides in `rebadge.jsonc` while preserving comments and formatting.
 */
export async function appendConfigOverrides(
  vfs: FileSystem,
  newOverrides: readonly ExactOverride[],
  configPath = DEFAULT_CONFIG_PATH,
): Promise<AppendOverridesResult> {
  if (!(await vfs.exists(configPath))) {
    throw new RebadgeError({
      code: "E_CONFIG_NOT_FOUND",
      message: `Configuration file "${configPath}" was not found.`,
      remediation: 'Run `rebadge init --from "<Old>" --to "<New>"` before saving overrides.',
    });
  }

  const bytes = await vfs.readBytes(configPath);
  const decoded = decodeBytes(bytes);
  if (decoded.text === undefined) {
    throw new RebadgeError({
      code: "E_CONFIG_INVALID",
      message: `Config file "${configPath}" is not valid UTF-8 text.`,
      remediation: `Save "${configPath}" as UTF-8 JSONC.`,
    });
  }

  const raw = decoded.text;
  const parsed = RebadgeConfigSchema.safeParse(parseJsoncStrict(raw, configPath));
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("; ");
    throw new RebadgeError({
      code: "E_CONFIG_INVALID",
      message: `Invalid rebadge configuration: ${issues}`,
      remediation: "Check rebadge.jsonc against `rebadge schema config`.",
    });
  }

  const currentOverrides: ExactOverride[] = (parsed.data.overrides ?? []).map((o) => ({
    from: o.from,
    to: o.to,
    ...(o.reason !== undefined ? { reason: o.reason } : {}),
  }));

  let added = 0;
  let updated = 0;
  for (const ov of newOverrides) {
    if (ov.from.length === 0 || ov.to.length === 0) continue;
    const entry: ExactOverride = {
      from: ov.from,
      to: ov.to,
      ...(ov.reason !== undefined && ov.reason.length > 0 ? { reason: ov.reason } : {}),
    };
    const idx = currentOverrides.findIndex((existing) => existing.from === ov.from);
    if (idx >= 0) {
      currentOverrides[idx] = entry;
      updated += 1;
    } else {
      currentOverrides.push(entry);
      added += 1;
    }
  }

  const edits = modify(raw, ["overrides"], currentOverrides, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
  });
  const nextText = applyEdits(raw, edits);
  const finalText = nextText.endsWith("\n") ? nextText : `${nextText}\n`;

  // Validate post-edit JSONC before writing
  RebadgeConfigSchema.parse(parseJsoncStrict(finalText, configPath));

  await vfs.writeBytesAtomic(configPath, new TextEncoder().encode(finalText));

  return {
    configPath,
    added,
    updated,
    total: currentOverrides.length,
    overrides: currentOverrides,
  };
}

export interface DetectedBrandCandidate {
  readonly name: string;
  readonly source: string;
  readonly confidence: number;
}

/**
 * Best-effort automatic old-brand detection from repository manifests (P3.06).
 */
export async function detectOldBrand(vfs: FileSystem): Promise<readonly DetectedBrandCandidate[]> {
  const candidates: DetectedBrandCandidate[] = [];

  if (await vfs.exists("package.json")) {
    try {
      const decoded = decodeBytes(await vfs.readBytes("package.json"));
      if (decoded.text) {
        const pkg = parseJsonc(decoded.text) as Record<string, unknown> | undefined;
        if (pkg && typeof pkg.name === "string" && pkg.name.trim()) {
          const clean = pkg.name.startsWith("@")
            ? (pkg.name.slice(1).split("/")[0] ?? pkg.name)
            : pkg.name;
          candidates.push({ name: clean, source: "package.json#name", confidence: 0.9 });
        }
        if (pkg && typeof pkg.productName === "string" && pkg.productName.trim()) {
          candidates.push({
            name: pkg.productName.trim(),
            source: "package.json#productName",
            confidence: 0.95,
          });
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  if (await vfs.exists("Cargo.toml")) {
    try {
      const decoded = decodeBytes(await vfs.readBytes("Cargo.toml"));
      const m = decoded.text?.match(/^\s*name\s*=\s*"([^"]+)"/m);
      if (m?.[1]) {
        candidates.push({ name: m[1], source: "Cargo.toml#package.name", confidence: 0.85 });
      }
    } catch {
      // ignore
    }
  }

  if (await vfs.exists("pyproject.toml")) {
    try {
      const decoded = decodeBytes(await vfs.readBytes("pyproject.toml"));
      const m = decoded.text?.match(/^\s*name\s*=\s*"([^"]+)"/m);
      if (m?.[1]) {
        candidates.push({ name: m[1], source: "pyproject.toml#project.name", confidence: 0.85 });
      }
    } catch {
      // ignore
    }
  }

  if (await vfs.exists("README.md")) {
    try {
      const decoded = decodeBytes(await vfs.readBytes("README.md"));
      const m = decoded.text?.match(/^#\s+([^\n#]+)/m);
      if (m?.[1]) {
        candidates.push({ name: m[1].trim(), source: "README.md#h1", confidence: 0.7 });
      }
    } catch {
      // ignore
    }
  }

  return candidates.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Render an initial commented `rebadge.jsonc` template.
 */
export function renderInitialConfigJsonc(params: {
  readonly from: string;
  readonly to: string;
  readonly presets: readonly string[];
  readonly upstream?: { readonly remote: string; readonly branch: string };
}): string {
  const obj: Record<string, unknown> = {
    version: 1,
    from: { name: params.from },
    to: { name: params.to },
    presets: [...params.presets],
  };
  if (params.upstream) {
    obj.upstream = params.upstream;
  }
  const body = JSON.stringify(obj, null, 2);
  return `// rebadge configuration — see \`rebadge schema config\` for all options.\n${body}\n`;
}
