/**
 * Phase 8 Hardening, Security, Cross-Platform & Documentation Integrity Tests (P8.01–P8.05).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ALL_ADAPTERS } from "@rebadge/adapters";
import {
  RebadgeError,
  type RebadgeErrorCode,
  compilePolicy,
  sanitizeTerminalText,
  validateSafeRegex,
} from "@rebadge/core";
import {
  FakeVcs,
  NodeFileSystem,
  applyPlan,
  buildPlan,
  normalizeSafeRelPath,
  resolveWithinRoot,
  undoPlan,
  verifyRepo,
} from "@rebadge/engine";
import { ADVISORY_CATALOG } from "@rebadge/presets";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

const ALL_ERROR_CODES: readonly RebadgeErrorCode[] = [
  "E_INVALID_NAME",
  "E_DUPLICATE_ALIAS",
  "E_SELF_OVERLAP",
  "E_UNSAFE_REGEX",
  "E_AMBIGUOUS_POLICY",
  "E_CONFIG_INVALID",
  "E_CONFIG_NOT_FOUND",
  "E_PRESET_NOT_FOUND",
  "E_PLAN_NOT_FOUND",
  "E_PLAN_INVALID",
  "E_PLAN_DRIFT",
  "E_REVIEW_REQUIRED",
  "E_ACTION_ADVISORIES",
  "E_DIRTY_WORKTREE",
  "E_PATH_ESCAPE",
  "E_RENAME_COLLISION",
  "E_APPLY_FAILED",
  "E_UNDO_FAILED",
  "E_VERIFY_FAILED",
  "E_SYNC_FAILED",
  "E_UNKNOWN_CLUSTER",
  "E_USAGE",
  "E_INTERNAL",
];

describe("Phase 8: Security, Cross-Platform & Documentation Hardening (P8.01–P8.05)", () => {
  it("rejects path traversal, NUL bytes, drive roots, oversized paths, and Windows reserved filenames (P8.01, P8.04)", () => {
    const hostilePaths = [
      "../secret.txt",
      "src/../../etc/passwd",
      "/etc/passwd",
      "C:\\Windows\\System32\\cmd.exe",
      "src/foo\0bar.ts",
      "CON",
      "src/NUL.txt",
      "packages/LPT1/index.ts",
      "a/".repeat(2100) + "file.ts",
    ];

    for (const bad of hostilePaths) {
      expect(() => normalizeSafeRelPath(bad), bad).toThrow(RebadgeError);
      try {
        normalizeSafeRelPath(bad);
      } catch (err) {
        expect(err).toBeInstanceOf(RebadgeError);
        expect((err as RebadgeError).code).toBe("E_PATH_ESCAPE");
      }
    }

    expect(() => resolveWithinRoot("/tmp/repo", "../../escape")).toThrow(RebadgeError);
  });

  it("rejects catastrophic-backtracking (ReDoS) regexes in policy rules with E_UNSAFE_REGEX (P8.02)", () => {
    const dangerousPatterns = ["(a+)+$", "([a-zA-Z]+)*foo", "(\\w+)\\1+", "a".repeat(600)];

    for (const pattern of dangerousPatterns) {
      const check = validateSafeRegex(pattern);
      expect(check.safe, pattern).toBe(false);
      expect(() =>
        compilePolicy([
          {
            id: "test-unsafe",
            source: { kind: "project-config" },
            when: { textRegex: pattern },
            then: { action: "protect", reason: "unsafe test" },
          },
        ]),
      ).toThrow(RebadgeError);
    }
  });

  it("strips ANSI CSI/OSC escape sequences and C0 control chars in terminal output (P8.01)", () => {
    const hostile = "src/\u001b]52;c;ZGF0YQ==\u0007\u001b[31mevil\u001b[0m\u0007.ts";
    const cleaned = sanitizeTerminalText(hostile);
    expect(cleaned).not.toContain("\u001b");
    expect(cleaned).not.toContain("\u0007");
    expect(cleaned).toContain("evil");
  });

  it("confines symlinks, preserves CRLF + UTF-8 BOM + executable mode, and restores byte-identically on real FS (P8.01, P8.04)", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rebadge-hardening-"));
    const outsideFile = path.join(tmpRoot, "outside-secret.txt");
    const repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(path.join(repoDir, "scripts"), { recursive: true });

    try {
      fs.writeFileSync(outsideFile, "Acme Cloud external secret must never be touched\n");
      // Symlink pointing outside repo root (file symlinks may require SeCreateSymbolicLinkPrivilege on Windows)
      try {
        fs.symlinkSync(outsideFile, path.join(repoDir, "escape-link.txt"), "file");
      } catch {
        // Non-privileged Windows environments without Developer Mode
      }
      // Symlink cycle inside repo root (junction works without elevation on Windows)
      fs.symlinkSync(
        repoDir,
        path.join(repoDir, "loop-dir"),
        process.platform === "win32" ? "junction" : "dir",
      );

      // UTF-8 BOM + CRLF + executable script
      const scriptPath = path.join(repoDir, "scripts", "acme-cloud-run.sh");
      const bomCrlf = "\uFEFF#!/usr/bin/env bash\r\necho 'Acme Cloud'\r\n";
      fs.writeFileSync(scriptPath, bomCrlf, "utf8");
      fs.chmodSync(scriptPath, 0o755);

      const vfs = new NodeFileSystem(repoDir);
      const vcs = new FakeVcs({ isRepo: false });

      const planRes = await buildPlan({
        vfs,
        vcs,
        adapters: ALL_ADAPTERS,
        cliOverrides: { from: "Acme Cloud", to: "North Star", presets: ["oss-attribution"] },
      });

      const applyRes = await applyPlan(planRes.plan, {
        vfs,
        vcs,
        expectedPlanHash: planRes.plan.planHash,
        allowDirty: true,
      });
      expect(applyRes.filesModified).toBeGreaterThanOrEqual(1);

      // External symlink target MUST remain untouched
      expect(fs.readFileSync(outsideFile, "utf8")).toBe(
        "Acme Cloud external secret must never be touched\n",
      );

      // Renamed executable preserved BOM, CRLF, and executable mode bits
      const renamedScript = path.join(repoDir, "scripts", "north-star-run.sh");
      expect(fs.existsSync(renamedScript)).toBe(true);
      const rewritten = fs.readFileSync(renamedScript, "utf8");
      expect(rewritten).toBe("\uFEFF#!/usr/bin/env bash\r\necho 'North Star'\r\n");
      if (process.platform !== "win32") {
        expect(fs.statSync(renamedScript).mode & 0o111).not.toBe(0);
      }

      // Verify passes cleanly
      const verify = await verifyRepo({
        vfs,
        vcs,
        adapters: ALL_ADAPTERS,
        cliOverrides: { from: "Acme Cloud", to: "North Star", presets: ["oss-attribution"] },
      });
      expect(verify.ok).toBe(true);
      expect(verify.idempotent).toBe(true);

      // Undo restores original filename and exact bytes
      await undoPlan({ vfs });
      expect(fs.existsSync(scriptPath)).toBe(true);
      expect(fs.existsSync(renamedScript)).toBe(false);
      expect(fs.readFileSync(scriptPath, "utf8")).toBe(bomCrlf);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("documents every RebadgeErrorCode anchor in docs/errors.md and every Advisory ID in docs/advisories.md (P8.05)", () => {
    const errorsDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/errors.md"), "utf8");
    for (const code of ALL_ERROR_CODES) {
      const anchor = code.toLowerCase();
      expect(errorsDoc, `Missing docs/errors.md section for ${code}`).toContain(
        `### \`${anchor}\``,
      );
    }

    const advisoriesDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/advisories.md"), "utf8");
    for (const adv of ADVISORY_CATALOG) {
      expect(advisoriesDoc, `Missing docs/advisories.md section for ${adv.id}`).toContain(
        `### \`${adv.id}\``,
      );
    }
  });
});
