/**
 * @rebadge/cli — Main testable CLI runner (`runCli`) and public exports (P3.05–P3.12).
 */
import path from "node:path";
import { RebadgeError, type ExitCode } from "@rebadge/core";
import {
  GitVcs,
  NodeFileSystem,
  NodeProcessPort,
  NullReporter,
  type AdapterHook,
  type FileSystem,
  type ProcessPort,
  type Reporter,
  type Vcs,
} from "@rebadge/engine";
import { ALL_ADAPTERS } from "@rebadge/adapters";
import { startMcpServer as defaultStartMcpServer } from "@rebadge/mcp";
import { parseCliArgs } from "./args.js";
import { dispatchCommand } from "./commands.js";
import {
  buildErrorEnvelope,
  createStyler,
  errorCodeToExitCode,
  formatErrorText,
} from "./output.js";

export const CLI_VERSION = "0.1.1";

export * from "./args.js";
export * from "./output.js";
export * from "./commands.js";
export * from "./skills-installer.js";

export interface CliRuntimeIo {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly isTty?: boolean;
  readonly stdout?: (chunk: string) => void;
  readonly stderr?: (chunk: string) => void;
  readonly promptLine?: (question: string) => Promise<string>;
  readonly vfs?: FileSystem;
  readonly vcs?: Vcs;
  readonly proc?: ProcessPort;
  readonly adapters?: readonly AdapterHook[];
  readonly startMcpServer?: (cwd: string) => Promise<void>;
}

/**
 * Execute the rebadge CLI against `argv` with injectable I/O streams and ports.
 * Returns a stable exit code (0–6) without calling `process.exit()`.
 */
export async function runCli(argv: readonly string[], io: CliRuntimeIo = {}): Promise<ExitCode> {
  const stdout = io.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const stderr = io.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const env = io.env ?? process.env;
  const isTty = io.isTty ?? Boolean(process.stdout.isTTY);
  const isInteractiveTty =
    io.isTty !== undefined
      ? io.isTty && Boolean(io.promptLine || process.stdin.isTTY)
      : Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const envNoColor = Boolean(env.NO_COLOR && env.NO_COLOR !== "0");

  let jsonMode = argv.includes("--json");
  let quietMode = argv.includes("--quiet") || argv.includes("-q");
  let colorEnabled = isTty && !envNoColor && !argv.includes("--no-color");
  let commandKind = "cli";

  try {
    const parsed = parseCliArgs(argv);
    jsonMode = parsed.flags.json;
    quietMode = parsed.flags.quiet;
    colorEnabled = isTty && !envNoColor && !parsed.flags.noColor;
    commandKind = parsed.command;

    const cwd = path.resolve(parsed.flags.cwd ?? io.cwd ?? process.cwd());
    const proc = io.proc ?? new NodeProcessPort();
    const vfs = io.vfs ?? new NodeFileSystem(cwd);
    const vcs = io.vcs ?? new GitVcs(cwd, proc);
    const styler = createStyler(colorEnabled);

    const reporter: Reporter = parsed.flags.verbose
      ? {
          emit(event) {
            if (event.type === "stage:end") {
              stderr(
                `[rebadge] ${event.stage}: ${event.durationMs}ms${event.detail ? ` (${event.detail})` : ""}\n`,
              );
            } else if (event.type === "warning") {
              stderr(`[rebadge warn] ${event.message}\n`);
            }
          },
        }
      : new NullReporter();

    const output = await dispatchCommand({
      args: parsed,
      cwd,
      vfs,
      vcs,
      proc,
      adapters: io.adapters ?? ALL_ADAPTERS,
      reporter,
      styler,
      isInteractiveTty,
      writeStdout: stdout,
      ...(io.promptLine ? { promptLine: io.promptLine } : {}),
      startMcpServer: io.startMcpServer ?? defaultStartMcpServer,
    });

    if (jsonMode) {
      stdout(`${JSON.stringify(output.envelope, null, 2)}\n`);
    } else if (!quietMode) {
      stdout(output.humanText);
    }

    return output.exitCode;
  } catch (err) {
    const styler = createStyler(colorEnabled);
    const rebadgeErr =
      err instanceof RebadgeError
        ? err
        : new RebadgeError({
            code: "E_INTERNAL",
            message: err instanceof Error ? err.message : String(err),
            remediation: "Re-run with `--verbose` and report the issue if it persists.",
          });

    const exitCode = errorCodeToExitCode(rebadgeErr.code);
    if (jsonMode) {
      const envObj = buildErrorEnvelope(commandKind, rebadgeErr);
      stdout(`${JSON.stringify(envObj, null, 2)}\n`);
    } else {
      stderr(formatErrorText(rebadgeErr, styler));
    }
    return exitCode;
  }
}
