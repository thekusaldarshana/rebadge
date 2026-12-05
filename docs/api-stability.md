# API Stability, Versioning & Platform Support Matrix

## 1. `0.x` Stability Levels

During `0.x`, `rebadge` follows pragmatic semantic versioning: additive changes ship in `0.x.y` patches; breaking changes on `stable` surfaces increment the minor version (`0.(x+1).0`) with migration notes.

| Surface | Package / Interface | `0.1.x` Stability | Compatibility Guarantee |
| --- | --- | --- | --- |
| CLI commands & exit codes (`0`–`6`) | `rebadge` / `@rebadge/cli` | **Stable** | Exit codes and core subcommands (`init`, `scan`, `doctor`, `plan`, `review`, `decide`, `apply`, `verify`, `undo`, `explain`, `sync`, `mcp`) will not break without a minor bump. |
| JSON Contract v1 (`--json`) | `@rebadge/presets/schemas/*.schema.json` | **Frozen (v1)** | Validated in CI by `packages/presets/src/contract.test.ts`. Additive optional fields allowed; removing/renaming v1 required keys requires bumping `schemaVersion` to `"2"`. |
| Config & Decisions files | `rebadge.jsonc`, `.rebadge/decisions.jsonc` | **Frozen (v1)** | `version: 1` remains supported; any future `version: 2` will ship an automated migration path. |
| MCP Server tools & annotations | `@rebadge/mcp` (`rebadge mcp`) | **Beta** | Tool names and `planHash` safety semantics are stable; optional output fields may expand. |
| Pure domain core API | `@rebadge/core` | **Beta** | Core types (`BrandSpec`, `Name`, `Occurrence`, `PolicyRule`, `RebadgeError`) are stable; helper internals may refine before `1.0`. |
| Engine & VFS ports | `@rebadge/engine` | **Beta** | `buildPlan`, `applyPlan`, `undoPlan`, `verifyRepo`, `sync*`, and `FileSystem`/`Vcs` port interfaces may gain optional parameters before `1.0`. |
| Adapters & Presets | `@rebadge/adapters`, `@rebadge/presets` | **Beta** | Built-in presets and adapters are additive; `Adapter` interface may evolve before `1.0`. |
| Conformance & Testkit | `@rebadge/testkit` | **Internal / Experimental** | Private workspace test harness; not published as a stable public API in `0.1.0`. |

## 2. Deprecation & Config Migration Policy

1. **Deprecation window:** Deprecated CLI flags, config keys, or preset names emit a structured warning in both human output and the JSON envelope `warnings` array for at least one minor release before removal.
2. **Schema-versioned configs:** `rebadge.jsonc` and `.rebadge/decisions.jsonc` include an explicit `version: 1` field and `$schema` pointer (`rebadge schema config` / `rebadge schema decisions`).
3. **Migration path:** When a `version: 2` config schema is introduced, `rebadge` will continue reading `version: 1` configs via an in-memory upgrader and provide a `rebadge config migrate` command to rewrite files losslessly.

## 3. Cross-Platform Support Matrix

`rebadge` requires **Node.js `>= 22.0.0`** (ESM only).

| Platform | Architecture | Status | Specific Hardening & Known Limitations |
| --- | --- | --- | --- |
| **Linux** (Ubuntu, Debian, Alpine, Arch) | `x64`, `arm64` | **Tier 1 (Verified locally + CI)** | Case-sensitive FS; POSIX file mode bits (`0o755` executables) preserved across atomic writes and renames. |
| **macOS** (14+) | `arm64`, `x64` | **Tier 1 (CI matrix)** | Case-insensitive APFS handled via two-step temporary rename (`a` → `.rebadge-tmp-...` → `A`) when case-only renames occur; case-collision detection prevents silent overwrites. |
| **Windows** (11 / Server 2022) | `x64`, `arm64` | **Tier 1 (CI matrix)** | CRLF (`\r\n`) and UTF-8 BOM preserved byte-identically; all internal paths normalized to POSIX `/`; Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`) rejected with `E_PATH_ESCAPE`. **Limitation:** Paths > 260 chars require Windows Long Paths enabled in OS/Git (`git config --global core.longpaths true`); POSIX executable mode bits are not natively enforced on NTFS. |

### Encoding & File Safety Invariants (All OSes)
- **UTF-8 / UTF-8 BOM / CRLF / LF:** Preserved verbatim on every modified file.
- **UTF-16 & Binary files:** Detected automatically and never corrupted by text rewriting.
- **Atomic writes:** Writes go to a same-directory temporary file and rename into place so interrupted runs never leave half-written files.
