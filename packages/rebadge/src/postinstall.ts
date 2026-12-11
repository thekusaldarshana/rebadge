/**
 * Safe, zero-network postinstall hook for global `npm i -g rebadge` installs.
 *
 * Copies the bundled `skills/rebadge/` pack to `~/.agents/skills/rebadge` and links it
 * into detected agent harnesses (Claude Code, Codex, Gemini/Antigravity, OpenCode,
 * Cursor, Windsurf, Copilot). Set `REBADGE_SKIP_SKILL_INSTALL=1` to opt out.
 */
import { installRebadgeSkills } from "@rebadge/cli";

function shouldAutoInstallSkills(): boolean {
  if (process.env.REBADGE_SKIP_SKILL_INSTALL === "1") return false;
  if (process.env.CI === "true" || process.env.CI === "1") return false;
  if (process.env.GITHUB_ACTIONS === "true") return false;
  return process.env.npm_config_global === "true";
}

if (shouldAutoInstallSkills()) {
  try {
    const result = installRebadgeSkills({
      scope: "global",
      fromModuleUrl: import.meta.url,
    });
    const linked =
      result.agents.length > 0 ? ` (linked: ${result.agents.map((a) => a.agent).join(", ")})` : "";
    process.stderr.write(`rebadge: installed agent skill to ${result.canonicalDir}${linked}\n`);
  } catch {
    // Never fail package installation on read-only or restricted environments.
  }
}
