/**
 * Cross-platform installer for the bundled `rebadge` agent skill pack.
 *
 * Installs `skills/rebadge/` into the universal `~/.agents/skills/rebadge` (or project
 * `.agents/skills/rebadge`) directory and links it into detected agent harnesses
 * (Claude Code, Codex, Antigravity/Gemini, OpenCode, Cursor, Windsurf, Copilot).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type SkillScope = "global" | "project";

export type SkillAgentId =
  | "claude-code"
  | "codex"
  | "gemini"
  | "antigravity"
  | "opencode"
  | "cursor"
  | "windsurf"
  | "copilot";

export interface SkillAgentSpec {
  readonly id: SkillAgentId;
  readonly label: string;
  readonly globalDetectSegments: readonly string[];
  readonly globalSkillsSegments: readonly string[];
  readonly projectDetectSegments?: readonly string[];
  readonly projectSkillsSegments?: readonly string[];
}

export const SKILL_NAME = "rebadge";

export const KNOWN_SKILL_AGENTS: readonly SkillAgentSpec[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    globalDetectSegments: [".claude"],
    globalSkillsSegments: [".claude", "skills"],
    projectDetectSegments: [".claude"],
    projectSkillsSegments: [".claude", "skills"],
  },
  {
    id: "codex",
    label: "Codex",
    globalDetectSegments: [".codex"],
    globalSkillsSegments: [".codex", "skills"],
    projectDetectSegments: [".codex"],
    projectSkillsSegments: [".codex", "skills"],
  },
  {
    id: "gemini",
    label: "Gemini / Antigravity",
    globalDetectSegments: [".gemini", "config"],
    globalSkillsSegments: [".gemini", "config", "skills"],
  },
  {
    id: "antigravity",
    label: "Antigravity",
    globalDetectSegments: [".gemini", "antigravity"],
    globalSkillsSegments: [".gemini", "antigravity", "skills"],
  },
  {
    id: "opencode",
    label: "OpenCode",
    globalDetectSegments: [".config", "opencode"],
    globalSkillsSegments: [".config", "opencode", "skills"],
    projectDetectSegments: [".opencode"],
    projectSkillsSegments: [".opencode", "skills"],
  },
  {
    id: "cursor",
    label: "Cursor",
    globalDetectSegments: [".cursor"],
    globalSkillsSegments: [".cursor", "skills"],
    projectDetectSegments: [".cursor"],
    projectSkillsSegments: [".cursor", "skills"],
  },
  {
    id: "windsurf",
    label: "Windsurf",
    globalDetectSegments: [".windsurf"],
    globalSkillsSegments: [".windsurf", "skills"],
    projectDetectSegments: [".windsurf"],
    projectSkillsSegments: [".windsurf", "skills"],
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    globalDetectSegments: [".copilot"],
    globalSkillsSegments: [".copilot", "skills"],
  },
];

export interface SkillLinkOutcome {
  readonly agent: SkillAgentId;
  readonly path: string;
  readonly method: "symlink" | "junction" | "copy" | "copy-fallback";
}

export interface SkillInstallResult {
  readonly scope: SkillScope;
  readonly sourceDir: string;
  readonly canonicalDir: string;
  readonly filesInstalled: readonly string[];
  readonly agents: readonly SkillLinkOutcome[];
}

export interface SkillUninstallResult {
  readonly scope: SkillScope;
  readonly removed: readonly string[];
}

export interface SkillStatusEntry {
  readonly id: string;
  readonly path: string;
  readonly installed: boolean;
  readonly detected: boolean;
}

export interface SkillStatusResult {
  readonly scope: SkillScope;
  readonly sourceDir: string | null;
  readonly canonical: SkillStatusEntry;
  readonly agents: readonly SkillStatusEntry[];
}

export interface InstallSkillsOptions {
  readonly scope?: SkillScope;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly sourceDir?: string;
  readonly agents?: readonly string[];
  readonly copy?: boolean;
  readonly fromModuleUrl?: string;
}

export interface UninstallSkillsOptions {
  readonly scope?: SkillScope;
  readonly cwd?: string;
  readonly homeDir?: string;
}

export interface SkillsStatusOptions {
  readonly scope?: SkillScope;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly sourceDir?: string;
  readonly fromModuleUrl?: string;
}

function pathExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function dirExists(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function safeRealpath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * Locate the bundled `skills/rebadge/` directory from either the published npm package
 * (`packages/rebadge/skills/rebadge`) or the monorepo root (`skills/rebadge`).
 */
export function resolveBundledSkillSource(fromModuleUrl?: string): string | null {
  let startDir: string;
  try {
    startDir = path.dirname(fileURLToPath(fromModuleUrl ?? import.meta.url));
  } catch {
    startDir = process.cwd();
  }

  const candidates = [
    path.resolve(startDir, "../skills", SKILL_NAME),
    path.resolve(startDir, "../../skills", SKILL_NAME),
    path.resolve(startDir, "../../../skills", SKILL_NAME),
    path.resolve(startDir, "../../../../skills", SKILL_NAME),
    path.resolve(process.cwd(), "skills", SKILL_NAME),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "SKILL.md"))) {
      return candidate;
    }
  }
  return null;
}

function copyDirectoryRecursive(src: string, dest: string, prefix = ""): string[] {
  fs.mkdirSync(dest, { recursive: true });
  const copied: string[] = [];
  const entries = fs
    .readdirSync(src, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      copied.push(...copyDirectoryRecursive(srcPath, destPath, rel));
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      copied.push(rel);
    }
  }
  return copied;
}

function getBaseRoot(scope: SkillScope, cwd: string, homeDir: string): string {
  return scope === "global" ? path.resolve(homeDir) : path.resolve(cwd);
}

function getCanonicalDir(scope: SkillScope, cwd: string, homeDir: string): string {
  return path.join(getBaseRoot(scope, cwd, homeDir), ".agents", "skills", SKILL_NAME);
}

function resolveAgentPaths(
  spec: SkillAgentSpec,
  scope: SkillScope,
  cwd: string,
  homeDir: string,
): { readonly detectDir: string; readonly targetDir: string } | null {
  const base = getBaseRoot(scope, cwd, homeDir);
  if (scope === "global") {
    return {
      detectDir: path.join(base, ...spec.globalDetectSegments),
      targetDir: path.join(base, ...spec.globalSkillsSegments, SKILL_NAME),
    };
  }
  if (!spec.projectDetectSegments || !spec.projectSkillsSegments) {
    return null;
  }
  return {
    detectDir: path.join(base, ...spec.projectDetectSegments),
    targetDir: path.join(base, ...spec.projectSkillsSegments, SKILL_NAME),
  };
}

/**
 * Install the bundled `rebadge` skill pack to `.agents/skills/rebadge` and link it into
 * detected (or explicitly selected) agent skill directories.
 */
export function installRebadgeSkills(options: InstallSkillsOptions = {}): SkillInstallResult {
  const scope: SkillScope = options.scope ?? "global";
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? os.homedir();
  const sourceDir = options.sourceDir ?? resolveBundledSkillSource(options.fromModuleUrl);

  if (!sourceDir || !fs.existsSync(path.join(sourceDir, "SKILL.md"))) {
    throw new Error(
      "Could not locate bundled `skills/rebadge/SKILL.md` in the rebadge installation.",
    );
  }

  const canonicalDir = getCanonicalDir(scope, cwd, homeDir);
  if (safeRealpath(sourceDir) !== safeRealpath(canonicalDir)) {
    fs.rmSync(canonicalDir, { recursive: true, force: true });
  }
  const filesInstalled = copyDirectoryRecursive(sourceDir, canonicalDir);

  const explicitSet =
    options.agents && options.agents.length > 0
      ? new Set(options.agents.map((a) => a.trim().toLowerCase()))
      : null;
  const includeAll = explicitSet?.has("*") ?? false;

  const canonicalParentReal = safeRealpath(path.dirname(canonicalDir));
  const outcomes: SkillLinkOutcome[] = [];

  for (const spec of KNOWN_SKILL_AGENTS) {
    const resolved = resolveAgentPaths(spec, scope, cwd, homeDir);
    if (!resolved) continue;

    const selected =
      includeAll ||
      (explicitSet !== null ? explicitSet.has(spec.id) : dirExists(resolved.detectDir));
    if (!selected) continue;

    const targetParent = path.dirname(resolved.targetDir);
    fs.mkdirSync(targetParent, { recursive: true });

    // Skip if agent's skills dir resolves to the exact same canonical dir
    if (safeRealpath(targetParent) === canonicalParentReal) {
      continue;
    }

    fs.rmSync(resolved.targetDir, { recursive: true, force: true });

    if (options.copy) {
      copyDirectoryRecursive(canonicalDir, resolved.targetDir);
      outcomes.push({ agent: spec.id, path: resolved.targetDir, method: "copy" });
      continue;
    }

    const isWin = process.platform === "win32";
    const linkTarget = isWin
      ? path.resolve(canonicalDir)
      : path.relative(targetParent, canonicalDir);
    const linkType = isWin ? "junction" : "dir";

    try {
      fs.symlinkSync(linkTarget, resolved.targetDir, linkType);
      outcomes.push({
        agent: spec.id,
        path: resolved.targetDir,
        method: isWin ? "junction" : "symlink",
      });
    } catch {
      copyDirectoryRecursive(canonicalDir, resolved.targetDir);
      outcomes.push({ agent: spec.id, path: resolved.targetDir, method: "copy-fallback" });
    }
  }

  return {
    scope,
    sourceDir,
    canonicalDir,
    filesInstalled,
    agents: outcomes,
  };
}

/**
 * Remove installed `rebadge` skill links and canonical copy for the selected scope.
 */
export function uninstallRebadgeSkills(options: UninstallSkillsOptions = {}): SkillUninstallResult {
  const scope: SkillScope = options.scope ?? "global";
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? os.homedir();
  const removed: string[] = [];

  for (const spec of KNOWN_SKILL_AGENTS) {
    const resolved = resolveAgentPaths(spec, scope, cwd, homeDir);
    if (!resolved) continue;
    if (pathExists(resolved.targetDir)) {
      fs.rmSync(resolved.targetDir, { recursive: true, force: true });
      removed.push(resolved.targetDir);
    }
  }

  const canonicalDir = getCanonicalDir(scope, cwd, homeDir);
  if (pathExists(canonicalDir)) {
    fs.rmSync(canonicalDir, { recursive: true, force: true });
    removed.push(canonicalDir);
  }

  return { scope, removed };
}

/**
 * Inspect whether the `rebadge` skill is installed in canonical and detected agent directories.
 */
export function getRebadgeSkillsStatus(options: SkillsStatusOptions = {}): SkillStatusResult {
  const scope: SkillScope = options.scope ?? "global";
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? os.homedir();
  const sourceDir = options.sourceDir ?? resolveBundledSkillSource(options.fromModuleUrl);
  const canonicalDir = getCanonicalDir(scope, cwd, homeDir);

  const agents: SkillStatusEntry[] = [];
  for (const spec of KNOWN_SKILL_AGENTS) {
    const resolved = resolveAgentPaths(spec, scope, cwd, homeDir);
    if (!resolved) continue;
    agents.push({
      id: spec.id,
      path: resolved.targetDir,
      installed: fs.existsSync(path.join(resolved.targetDir, "SKILL.md")),
      detected: dirExists(resolved.detectDir),
    });
  }

  return {
    scope,
    sourceDir,
    canonical: {
      id: "agents",
      path: canonicalDir,
      installed: fs.existsSync(path.join(canonicalDir, "SKILL.md")),
      detected: true,
    },
    agents,
  };
}
