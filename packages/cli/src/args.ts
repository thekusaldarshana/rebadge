/**
 * Zero-dependency CLI argument parser built on `node:util.parseArgs` (P3.05).
 */
import { parseArgs } from "node:util";
import { RebadgeError } from "@rebadge/core";

export const KNOWN_COMMANDS = new Set([
  "init",
  "scan",
  "discover",
  "override",
  "doctor",
  "plan",
  "diff",
  "review",
  "decide",
  "apply",
  "verify",
  "handoff",
  "undo",
  "explain",
  "config",
  "evaluate",
  "schema",
  "agent-docs",
  "skills",
  "sync",
  "mcp",
]);

export interface ParsedCliArgs {
  readonly command: string;
  readonly positionals: readonly string[];
  readonly flags: {
    readonly json: boolean;
    readonly cwd?: string;
    readonly config?: string;
    readonly quiet: boolean;
    readonly verbose: boolean;
    readonly noColor: boolean;
    readonly yes: boolean;
    readonly help: boolean;
    readonly version: boolean;
    readonly from?: string;
    readonly to?: string;
    readonly presets?: readonly string[];
    readonly save: boolean;
    readonly format?: string;
    readonly check: boolean;
    readonly out?: string;
    readonly limit?: number;
    readonly cursor?: string;
    readonly as?: string;
    readonly reason?: string;
    readonly by?: string;
    readonly pattern?: string;
    readonly surface?: string;
    readonly path?: string;
    readonly plan?: string;
    readonly planHash?: string;
    readonly allowOpen: boolean;
    readonly allowDirty: boolean;
    readonly includeUntracked: boolean;
    readonly regenerate: boolean;
    readonly commit: boolean;
    readonly message?: string;
    readonly oracle: boolean;
    readonly strict: boolean;
    readonly upstream?: string;
    readonly branch?: string;
    readonly ref?: string;
    readonly snapshotOnly: boolean;
    readonly deleteBranch: boolean;
    readonly dryRun: boolean;
    readonly diff: boolean;
    readonly stat: boolean;
    readonly accept: boolean;
    readonly apply: boolean;
    readonly kind?: string;
    readonly global: boolean;
    readonly project: boolean;
    readonly agents?: readonly string[];
    readonly copy: boolean;
  };
}

function getString(v: string | boolean | (string | boolean)[] | undefined): string | undefined {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    const last = v[v.length - 1];
    return typeof last === "string" ? last : undefined;
  }
  return undefined;
}

function getBool(v: string | boolean | (string | boolean)[] | undefined): boolean {
  if (typeof v === "boolean") return v;
  if (Array.isArray(v)) return Boolean(v[v.length - 1]);
  return false;
}

function getStringList(
  v: string | boolean | (string | boolean)[] | undefined,
): string[] | undefined {
  if (v === undefined) return undefined;
  const raw = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      for (const part of item.split(",")) {
        const trimmed = part.trim();
        if (trimmed) out.push(trimmed);
      }
    }
  }
  return out.length > 0 ? out : undefined;
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: "boolean", default: false },
        cwd: { type: "string" },
        config: { type: "string" },
        quiet: { type: "boolean", short: "q", default: false },
        verbose: { type: "boolean", default: false },
        "no-color": { type: "boolean", default: false },
        yes: { type: "boolean", short: "y", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
        from: { type: "string" },
        to: { type: "string" },
        preset: { type: "string", multiple: true },
        presets: { type: "string", multiple: true },
        save: { type: "boolean", default: false },
        format: { type: "string" },
        check: { type: "boolean", default: false },
        out: { type: "string" },
        limit: { type: "string" },
        cursor: { type: "string" },
        as: { type: "string" },
        reason: { type: "string" },
        by: { type: "string" },
        pattern: { type: "string" },
        surface: { type: "string" },
        path: { type: "string" },
        plan: { type: "string" },
        "plan-hash": { type: "string" },
        "allow-open": { type: "boolean", default: false },
        "allow-dirty": { type: "boolean", default: false },
        "include-untracked": { type: "boolean", default: false },
        regenerate: { type: "boolean", default: false },
        commit: { type: "boolean", default: false },
        message: { type: "string", short: "m" },
        oracle: { type: "boolean", default: false },
        strict: { type: "boolean", default: false },
        upstream: { type: "string" },
        branch: { type: "string" },
        ref: { type: "string" },
        "snapshot-only": { type: "boolean", default: false },
        "delete-branch": { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        diff: { type: "boolean", default: false },
        stat: { type: "boolean", default: false },
        accept: { type: "boolean", default: false },
        apply: { type: "boolean", default: false },
        kind: { type: "string" },
        global: { type: "boolean", short: "g", default: false },
        project: { type: "boolean", short: "p", default: false },
        agent: { type: "string", short: "a", multiple: true },
        copy: { type: "boolean", default: false },
      },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new RebadgeError({
      code: "E_USAGE",
      message: `Invalid CLI arguments: ${detail}`,
      remediation: "Run `rebadge --help` to see valid commands and options.",
    });
  }

  const values = parsed.values;
  const pos = parsed.positionals;

  const limitRaw = getString(values.limit);
  let limit: number | undefined;
  if (limitRaw !== undefined) {
    const n = Number(limitRaw);
    if (!Number.isInteger(n) || n <= 0) {
      throw new RebadgeError({
        code: "E_USAGE",
        message: `Invalid --limit value "${limitRaw}".`,
        remediation: "Pass a positive integer for `--limit`.",
      });
    }
    limit = n;
  }

  const first = pos[0];
  let command = "";
  let rest: readonly string[] = [];

  if (getBool(values.help)) {
    command = "help";
    rest = first ? [first, ...pos.slice(1)] : [];
  } else if (getBool(values.version) && !first) {
    command = "version";
  } else if (!first) {
    command = "help";
  } else if (KNOWN_COMMANDS.has(first)) {
    command = first;
    rest = pos.slice(1);
  } else if (pos.length === 2) {
    // Zero-config quick dry-run: `rebadge "Old Brand" "New Brand"`
    command = "quick-plan";
    rest = pos;
  } else {
    throw new RebadgeError({
      code: "E_USAGE",
      message: `Unknown command "${first}".`,
      remediation:
        'Run `rebadge --help`, or use `rebadge "<Old Brand>" "<New Brand>"` for a zero-config preview.',
    });
  }

  const cwd = getString(values.cwd);
  const config = getString(values.config);
  const from = getString(values.from);
  const to = getString(values.to);
  const combinedPresets = [
    ...(getStringList(values.preset) ?? []),
    ...(getStringList(values.presets) ?? []),
  ];
  const presets = combinedPresets.length > 0 ? combinedPresets : undefined;
  const format = getString(values.format);
  const out = getString(values.out);
  const cursor = getString(values.cursor);
  const asFlag = getString(values.as);
  const reason = getString(values.reason);
  const by = getString(values.by);
  const pattern = getString(values.pattern);
  const surface = getString(values.surface);
  const pathFlag = getString(values.path);
  const plan = getString(values.plan);
  const planHash = getString(values["plan-hash"]);
  const message = getString(values.message);
  const upstream = getString(values.upstream);
  const branch = getString(values.branch);
  const ref = getString(values.ref);
  const kind = getString(values.kind);
  const agents = getStringList(values.agent);

  return {
    command,
    positionals: rest,
    flags: {
      json: getBool(values.json),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(config !== undefined ? { config } : {}),
      quiet: getBool(values.quiet),
      verbose: getBool(values.verbose),
      noColor: getBool(values["no-color"]),
      yes: getBool(values.yes),
      help: getBool(values.help),
      version: getBool(values.version),
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      ...(presets !== undefined ? { presets } : {}),
      save: getBool(values.save),
      ...(format !== undefined ? { format } : {}),
      check: getBool(values.check),
      ...(out !== undefined ? { out } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
      ...(asFlag !== undefined ? { as: asFlag } : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(by !== undefined ? { by } : {}),
      ...(pattern !== undefined ? { pattern } : {}),
      ...(surface !== undefined ? { surface } : {}),
      ...(pathFlag !== undefined ? { path: pathFlag } : {}),
      ...(plan !== undefined ? { plan } : {}),
      ...(planHash !== undefined ? { planHash } : {}),
      allowOpen: getBool(values["allow-open"]),
      allowDirty: getBool(values["allow-dirty"]),
      includeUntracked: getBool(values["include-untracked"]),
      regenerate: getBool(values.regenerate),
      commit: getBool(values.commit),
      ...(message !== undefined ? { message } : {}),
      oracle: getBool(values.oracle),
      strict: getBool(values.strict),
      ...(upstream !== undefined ? { upstream } : {}),
      ...(branch !== undefined ? { branch } : {}),
      ...(ref !== undefined ? { ref } : {}),
      snapshotOnly: getBool(values["snapshot-only"]),
      deleteBranch: getBool(values["delete-branch"]),
      dryRun: getBool(values["dry-run"]),
      diff: getBool(values.diff),
      stat: getBool(values.stat),
      accept: getBool(values.accept),
      apply: getBool(values.apply),
      ...(kind !== undefined ? { kind } : {}),
      global: getBool(values.global),
      project: getBool(values.project),
      ...(agents !== undefined ? { agents } : {}),
      copy: getBool(values.copy),
    },
  };
}
