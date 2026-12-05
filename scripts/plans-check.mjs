#!/usr/bin/env node
/**
 * Validates the executable state of plans/ (ADR-0006):
 * - YAML frontmatter (title, status, updated) on every markdown file under plans/
 * - Relative markdown link integrity
 * - Task grammar (`- [ ]|[~]|[x]|[!] P<phase>.<nn>[a-z]? Title`) and unique task IDs
 * - Completed `[x]` tasks include an ISO date (YYYY-MM-DD)
 * - Status board in plans/plan.md matches done/total counts in each phase file
 * - Optional `--check-git` heuristic warning/check that code changes touch plans/log.md
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const TASK_LINE_RE = /^- \[([ ~x!])\] (P\d+\.\d+[a-z]?)\s+(.+)$/;
const ISO_DATE_RE = /\b20\d{2}-\d{2}-\d{2}\b/;
const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;

/**
 * Walk a directory recursively and return all `.md` file paths sorted lexicographically.
 * @param {string} dir
 * @returns {string[]}
 */
export function collectMarkdownFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * Parse YAML frontmatter block at the top of a markdown file.
 * @param {string} content
 * @returns {Record<string, string> | null}
 */
export function parseFrontmatter(content) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match || match[1] === undefined) return null;
  const fields = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim();
    fields[key] = val;
  }
  return fields;
}

/**
 * Strip fenced code blocks so regexes do not inspect example snippets.
 * @param {string} content
 * @returns {string}
 */
function stripCodeFences(content) {
  return content.replace(/```[\s\S]*?```/g, "");
}

/**
 * Validate a plans/ directory and return an array of error strings.
 * @param {string} plansDir
 * @returns {{ errors: string[], stats: { files: number, tasks: number, done: number } }}
 */
export function checkPlans(plansDir) {
  const errors = [];
  const files = collectMarkdownFiles(plansDir);
  if (files.length === 0) {
    return {
      errors: [`No markdown files found in ${plansDir}`],
      stats: { files: 0, tasks: 0, done: 0 },
    };
  }

  const seenTaskIds = new Map();
  const phaseCounts = new Map();
  let totalTasks = 0;
  let totalDone = 0;

  for (const file of files) {
    const rel = path.relative(plansDir, file).split(path.sep).join("/");
    const content = fs.readFileSync(file, "utf8");
    const fm = parseFrontmatter(content);
    if (!fm) {
      errors.push(`${rel}: missing YAML frontmatter (requires title, status, updated)`);
    } else {
      for (const req of ["title", "status", "updated"]) {
        if (!fm[req]) {
          errors.push(`${rel}: frontmatter missing required field '${req}'`);
        }
      }
      if (fm.updated && !ISO_DATE_RE.test(fm.updated)) {
        errors.push(
          `${rel}: frontmatter 'updated' must be ISO date YYYY-MM-DD (got '${fm.updated}')`,
        );
      }
    }

    const stripped = stripCodeFences(content);

    // Check relative links
    for (const match of stripped.matchAll(LINK_RE)) {
      const rawTarget = match[1];
      if (!rawTarget) continue;
      if (
        rawTarget.startsWith("http://") ||
        rawTarget.startsWith("https://") ||
        rawTarget.startsWith("#") ||
        rawTarget.startsWith("mailto:")
      ) {
        continue;
      }
      const [filePart] = rawTarget.split("#");
      if (!filePart) continue;
      const resolved = path.resolve(path.dirname(file), filePart);
      if (!fs.existsSync(resolved)) {
        errors.push(`${rel}: broken relative link '${rawTarget}'`);
      }
    }

    // Parse tasks in phase files
    if (rel.startsWith("phases/")) {
      let phaseTotal = 0;
      let phaseDone = 0;
      const lines = stripped.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (/^- \[.\] /.test(line)) {
          const m = TASK_LINE_RE.exec(line);
          if (!m) {
            errors.push(`${rel}:${i + 1}: invalid task grammar: ${line}`);
            continue;
          }
          const marker = m[1];
          const taskId = m[2];
          const rest = m[3] ?? "";
          if (!taskId) continue;

          if (seenTaskIds.has(taskId)) {
            errors.push(
              `${rel}:${i + 1}: duplicate task ID '${taskId}' (also in ${seenTaskIds.get(taskId)})`,
            );
          } else {
            seenTaskIds.set(taskId, `${rel}:${i + 1}`);
          }

          phaseTotal += 1;
          totalTasks += 1;
          if (marker === "x") {
            phaseDone += 1;
            totalDone += 1;
            if (!ISO_DATE_RE.test(rest)) {
              errors.push(
                `${rel}:${i + 1}: completed task '${taskId}' must include completion date (YYYY-MM-DD)`,
              );
            }
          }
        }
      }
      phaseCounts.set(rel, { done: phaseDone, total: phaseTotal });
    }
  }

  // Verify board in plan.md matches phase files
  const planFile = path.join(plansDir, "plan.md");
  if (!fs.existsSync(planFile)) {
    errors.push("plan.md: missing master plan file");
  } else {
    const planContent = fs.readFileSync(planFile, "utf8");
    const boardRowRe =
      /^\|\s*\[[^\]]+\]\((phases\/[^)]+)\)\s*\|[^|]+\|\s*([^|]+?)\s*\|\s*(\d+)\/(\d+)\s*\|$/gm;
    const seenPhases = new Set();
    for (const match of planContent.matchAll(boardRowRe)) {
      const phaseRel = match[1];
      const status = match[2];
      const boardDone = Number(match[3]);
      const boardTotal = Number(match[4]);
      if (!phaseRel) continue;
      seenPhases.add(phaseRel);

      const actual = phaseCounts.get(phaseRel);
      if (!actual) {
        errors.push(`plan.md: board references unknown phase '${phaseRel}'`);
        continue;
      }
      if (boardDone !== actual.done || boardTotal !== actual.total) {
        errors.push(
          `plan.md: board count for ${phaseRel} is ${boardDone}/${boardTotal}, but phase file has ${actual.done}/${actual.total}`,
        );
      }
      if (status === "done" && actual.done !== actual.total) {
        errors.push(
          `plan.md: ${phaseRel} marked 'done' on board but only ${actual.done}/${actual.total} complete`,
        );
      }
      if (status === "todo" && actual.done > 0) {
        errors.push(
          `plan.md: ${phaseRel} marked 'todo' on board but has ${actual.done} completed tasks`,
        );
      }
    }
    for (const phaseRel of phaseCounts.keys()) {
      if (!seenPhases.has(phaseRel)) {
        errors.push(`plan.md: phase file '${phaseRel}' is missing from the status board`);
      }
    }
  }

  return { errors, stats: { files: files.length, tasks: totalTasks, done: totalDone } };
}

/**
 * Optional git heuristic: if staged/changed code under packages/ exists, check that plans/log.md was updated.
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function checkGitLogHeuristic(repoRoot) {
  try {
    const diffOut = execFileSync("git", ["diff", "--name-only", "HEAD~1..HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const changed = diffOut.split(/\r?\n/).filter(Boolean);
    const touchedCode = changed.some((f) => f.startsWith("packages/"));
    const touchedLog = changed.includes("plans/log.md");
    if (touchedCode && !touchedLog) {
      return ["git heuristic: packages/ changed without updating plans/log.md"];
    }
  } catch {
    // Shallow or initial commit: skip heuristic cleanly
  }
  return [];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const checkGit = args.includes("--check-git");
  const rootArg = args.find((a) => !a.startsWith("-"));
  const repoRoot = rootArg ? path.resolve(rootArg) : process.cwd();
  const plansDir = path.join(repoRoot, "plans");

  const { errors, stats } = checkPlans(plansDir);
  if (checkGit) {
    errors.push(...checkGitLogHeuristic(repoRoot));
  }

  if (errors.length > 0) {
    process.stderr.write(`plans-check failed with ${errors.length} error(s):\n`);
    for (const err of errors) {
      process.stderr.write(`  - ${err}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(
    `plans-check ok: ${stats.files} plan files, ${stats.done}/${stats.tasks} tasks done.\n`,
  );
}
