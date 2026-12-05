# Security & Threat Model

`rebadge` is designed to run on **untrusted third-party repositories** (freshly cloned forks, unreviewed pull requests, and arbitrary community repos) without executing repository code or escaping the repository root.

## 1. Core Security Guarantees

1. **Zero repository code execution:** `rebadge` never runs `import()`, `require()`, `eval()`, `package.json` lifecycle scripts, or build hooks during `scan`, `doctor`, `plan`, `review`, `apply`, or `verify`. Optional lockfile regeneration (`--regenerate`) runs only explicit, allow-listed commands parsed without a shell.
2. **Strict repository-root confinement:** Every VFS read, write, rename, and MCP tool path argument passes through [`normalizeSafeRelPath`](../packages/engine/src/path-safety.ts) and [`resolveWithinRoot`](../packages/engine/src/path-safety.ts). Absolute paths, `..` traversal segments, NUL bytes, paths exceeding 4,096 characters, and Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`) are rejected with `E_PATH_ESCAPE`.
3. **Symlink escape & loop protection:** Directory walking uses `lstat` and tracks visited realpaths/inodes so symlink cycles never cause infinite recursion. Before opening or following any target, `assertRealpathInsideRoot` verifies the resolved target remains inside the repository root; symlinks pointing outside the repository are never followed or rewritten.
4. **Linear-time brand matching & ReDoS protection:**
   - Brand matching compiles all variants into a zero-dependency deterministic Trie (`packages/core/src/matcher.ts`), avoiding regex backtracking on repository text.
   - User-supplied policy regexes (`textRegex`, `lineRegex`) are statically validated by `validateSafeRegex` (`packages/core/src/policy.ts`), which rejects patterns > 512 characters, backreferences (`\1`–`\9`), and nested quantifiers (e.g. `(a+)+`, `(a*)*`, `(a|aa)+`) with `E_UNSAFE_REGEX` before compilation.
5. **Terminal escape injection neutralization:** Repository filenames, line snippets, and git metadata can contain hostile ANSI CSI/OSC escape sequences or C0/C1 control characters. All human CLI output passes through `sanitizeTerminalText` (`@rebadge/core`, applied in `packages/cli/src/output.ts`) before writing to stdout/stderr.
6. **No shell interpolation:** Git commands (`packages/engine/src/vcs.ts`) and optional regenerate commands execute via `child_process.execFile` with explicit argv arrays — never via `sh -c` or shell string concatenation.
7. **Zero network telemetry:** `rebadge` makes no outbound network requests and collects no telemetry or analytics.

## 2. Threat Matrix

| Threat | Attack Vector | Mitigation in `rebadge` | Test Coverage |
| --- | --- | --- | --- |
| Path traversal | `../../etc/passwd`, `C:\Windows\...`, `a\0b` in config, decisions, renames, or MCP args | `normalizeSafeRelPath` + `resolveWithinRoot` throw `E_PATH_ESCAPE` | `engine.test.ts`, `mcp.test.ts`, `hardening.test.ts` |
| Symlink escape / loop | Symlink pointing to `/etc` or parent dir cycle | `lstat` walk + `assertRealpathInsideRoot` + visited cycle guard | `testkit.test.ts`, `hardening.test.ts` |
| ReDoS in policy rules | Malicious `rebadge.jsonc` containing `(a+)+$` or `(\w+)\1+` | `validateSafeRegex` rejects with `E_UNSAFE_REGEX` | `core.test.ts`, `run-mutation-check.mjs`, `hardening.test.ts` |
| Terminal escape injection | Filenames or code lines containing `\x1b]52;...` or `\x1b[31m` | `sanitizeTerminalText` strips ANSI/OSC and control characters | `cli.test.ts`, `hardening.test.ts` |
| Command injection | Crafted git refs or `--regenerate` command strings | `execFile` argv arrays only, `--` separators, no shell | `sync.test.ts`, `vcs.ts` |
| Stale plan / race condition | Working tree mutated between `plan` and `apply` | Mandatory `planHash` + per-file SHA-256 verification (`E_PLAN_DRIFT`, exit 5) | `engine.test.ts`, `mcp.test.ts`, `run-mutation-check.mjs` |
| Silent over-rewriting | Agent or CI applies with unresolved review clusters | `apply` refuses open clusters (`E_REVIEW_REQUIRED`, exit 3) unless explicit `--allow-partial` | `cli.test.ts`, `mcp.test.ts`, `run-mutation-check.mjs` |
| Resource exhaustion | Giant binary/minified files or huge repos | Binary NUL-byte sniffing, minified/generated skip, per-file byte caps, bounded snippet/page outputs | `inventory.ts`, `agent-eval.test.ts`, `run-benchmarks.mjs` |
| Windows device-name DoS | Repo containing `CON`, `NUL.txt`, `LPT1` paths | `WINDOWS_RESERVED_RE` rejects reserved segments on all OSes | `path-safety.ts`, `hardening.test.ts` |

## 3. MCP Server Security Model

When running as an MCP server (`rebadge mcp`):

- The server is **strictly confined** to the working directory (`cwd`) passed at startup. Any `configPath`, `planOut`, or `target` escaping `cwd` returns `E_PATH_ESCAPE`.
- Every tool declares explicit MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`).
- Destructive tools (`rebadge_apply`, `rebadge_undo`, `rebadge_sync_run`) never auto-push to git remotes and never auto-resolve merge conflicts. `rebadge_apply` requires an explicit `planHash` from `rebadge_plan` or `rebadge_decide`.
- Identity-class advisories (`bundle-identity`, `url-scheme`, `update-feed-and-signing`, `oauth-clients`, `registry-name`) carry `needsHuman: true` so agents pause and ask the human owner rather than guessing external credentials or store IDs.

## 4. Reporting a Vulnerability

If you discover a security vulnerability in `rebadge`, please report it privately via GitHub Security Advisories on the repository rather than opening a public issue. Include:

- Affected package and version
- Minimal reproduction repository or config fixture
- Expected vs. actual behavior
