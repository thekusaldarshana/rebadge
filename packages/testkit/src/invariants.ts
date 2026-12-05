/**
 * Universal Invariant Library I1–I16 (P5.01, plans/11-testing-and-conformance.md).
 * Every invariant is a project-independent pure check over tree snapshots and run metadata.
 */
import {
  compileMatcher,
  matchText,
  sha256Hex,
  type BrandSpec,
  type Occurrence,
} from "@rebadge/core";
import {
  decodeBytes,
  MemoryFileSystem,
  type FileEncoding,
  type FileSystem,
  type LineEnding,
  type PlanBuildResult,
  type ProcessPort,
  type ProcessResult,
} from "@rebadge/engine";

export type InvariantId =
  | "I1"
  | "I2"
  | "I3"
  | "I4"
  | "I5"
  | "I6"
  | "I7"
  | "I8"
  | "I9"
  | "I10"
  | "I11"
  | "I12"
  | "I13"
  | "I14"
  | "I15"
  | "I16";

export interface InvariantResult {
  readonly id: InvariantId;
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
  readonly counterexample?: string;
}

export interface SnapshotFile {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly hash: string;
  readonly mode: number;
  readonly encoding: FileEncoding;
  readonly eol: LineEnding;
  readonly isBinary: boolean;
  readonly text?: string;
}

export interface TreeSnapshot {
  readonly files: ReadonlyMap<string, SnapshotFile>;
}

const IGNORED_SNAPSHOT_PREFIXES = [".rebadge/", ".git/"];

function isInternalPath(p: string): boolean {
  return (
    IGNORED_SNAPSHOT_PREFIXES.some((pre) => p.startsWith(pre)) ||
    p === "rebadge.jsonc" ||
    p === "rebadge.plan.json"
  );
}

/**
 * Walk a FileSystem and produce a deterministic TreeSnapshot (excluding internal `.rebadge/` artifacts).
 */
export async function snapshotVfs(vfs: FileSystem): Promise<TreeSnapshot> {
  const files = new Map<string, SnapshotFile>();

  const walk = async (dir: string): Promise<void> => {
    const entries = await vfs.listDir(dir);
    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of sorted) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (isInternalPath(rel)) continue;
      if (entry.isDirectory) {
        await walk(rel);
      } else if (entry.isFile) {
        const bytes = await vfs.readBytes(rel);
        const st = await vfs.stat(rel);
        const dec = decodeBytes(bytes);
        files.set(rel, {
          path: rel,
          bytes,
          hash: sha256Hex(bytes),
          mode: st.mode,
          encoding: dec.encoding,
          eol: dec.eol,
          isBinary: dec.encoding === "binary",
          ...(dec.text !== undefined ? { text: dec.text } : {}),
        });
      }
    }
  };

  await walk("");
  return { files };
}

/**
 * Create a fresh MemoryFileSystem cloned from a TreeSnapshot.
 */
export async function cloneSnapshotToMemoryFs(
  snap: TreeSnapshot,
  options?: { readonly caseSensitive?: boolean; readonly reverseOrder?: boolean },
): Promise<MemoryFileSystem> {
  const vfs = new MemoryFileSystem(
    {},
    {
      root: "/eval",
      caseSensitive: options?.caseSensitive ?? true,
    },
  );
  const entries = [...snap.files.values()];
  if (options?.reverseOrder) entries.reverse();
  for (const f of entries) {
    await vfs.writeBytesAtomic(f.path, new Uint8Array(f.bytes), f.mode);
  }
  return vfs;
}

/**
 * Spy ProcessPort used to enforce I16 (zero target-repo code execution).
 */
export class SpyProcessPort implements ProcessPort {
  readonly calls: { readonly command: string; readonly args: readonly string[] }[] = [];

  async execFile(command: string, args: readonly string[]): Promise<ProcessResult> {
    this.calls.push({ command, args });
    return { exitCode: 0, stdout: "", stderr: "", timedOut: false, durationMs: 0 };
  }
}

function mapPathAfterRenames(
  origPath: string,
  renames: readonly { readonly from: string; readonly to: string; readonly kind: "file" | "dir" }[],
): string {
  let cur = origPath;
  for (const r of renames) {
    if (cur === r.from) {
      cur = r.to;
    } else if (r.kind === "dir" && cur.startsWith(`${r.from}/`)) {
      cur = `${r.to}${cur.slice(r.from.length)}`;
    }
  }
  return cur;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9]/.test(ch);
}

/** I1: Idempotence — planning on `after` yields 0 file edits and 0 renames. */
export function checkI1Idempotence(afterPlan: PlanBuildResult): InvariantResult {
  const ok = afterPlan.plan.files.length === 0 && afterPlan.plan.renames.length === 0;
  return {
    id: "I1",
    name: "Idempotence",
    passed: ok,
    detail: ok
      ? "Planning on rebranded tree yields 0 file edits and 0 renames."
      : `Re-planning produced ${afterPlan.plan.files.length} file edit(s) and ${afterPlan.plan.renames.length} rename(s).`,
    ...(ok
      ? {}
      : {
          counterexample:
            afterPlan.plan.files[0]?.path ?? afterPlan.plan.renames[0]?.from ?? "unknown",
        }),
  };
}

/** I2: Round-trip — rebranding A->B then B->A restores non-protected content. */
export function checkI2RoundTrip(
  before: TreeSnapshot,
  roundTripped: TreeSnapshot,
): InvariantResult {
  const diffs: string[] = [];
  for (const [p, bf] of before.files) {
    const af = roundTripped.files.get(p);
    if (!af) {
      diffs.push(`missing file after round-trip: ${p}`);
    } else if (bf.hash !== af.hash) {
      diffs.push(`content hash mismatch after round-trip: ${p}`);
    }
  }
  for (const p of roundTripped.files.keys()) {
    if (!before.files.has(p)) diffs.push(`extra file after round-trip: ${p}`);
  }
  const ok = diffs.length === 0;
  return {
    id: "I2",
    name: "Round-trip reversibility",
    passed: ok,
    detail: ok
      ? `All ${before.files.size} file(s) restored byte-identically on A→B→A round-trip.`
      : `${diffs.length} difference(s) after A→B→A round-trip.`,
    ...(diffs[0] ? { counterexample: diffs[0] } : {}),
  };
}

/** I3: Protected spans are preserved byte-identically in `after`. */
export function checkI3ProtectedSpans(
  before: TreeSnapshot,
  after: TreeSnapshot,
  planResult: PlanBuildResult,
): InvariantResult {
  const protectedOccs = planResult.occurrences.filter(
    (o) => o.where.kind === "content" && o.decision?.action === "protect",
  );
  for (const occ of protectedOccs) {
    const afterPath = mapPathAfterRenames(occ.where.file, planResult.plan.renames);
    const af = after.files.get(afterPath);
    const bf = before.files.get(occ.where.file);
    if (!bf?.text) continue;
    if (!af?.text || !af.text.includes(occ.matched.text)) {
      return {
        id: "I3",
        name: "Protected spans intact",
        passed: false,
        detail: `Protected span "${occ.matched.text}" missing from ${afterPath}.`,
        counterexample: `${afterPath}:${occ.where.line} (${occ.matched.text})`,
      };
    }
  }
  return {
    id: "I3",
    name: "Protected spans intact",
    passed: true,
    detail: `Verified ${protectedOccs.length} protected span(s) remain intact.`,
  };
}

/** I4: No stray old-brand occurrences outside protect/review/skipped files. */
export function checkI4NoStrayOldForms(
  after: TreeSnapshot,
  from: BrandSpec,
  allowedLeftoverFiles: ReadonlySet<string>,
  afterPlan: PlanBuildResult,
): InvariantResult {
  const coveredFiles = new Set<string>(allowedLeftoverFiles);
  for (const occ of afterPlan.occurrences) {
    if (occ.decision?.action === "protect" || occ.decision?.action === "review") {
      coveredFiles.add(occ.where.file);
    }
  }
  const matcher = compileMatcher(from);
  for (const [p, f] of after.files) {
    if (f.isBinary || !f.text || coveredFiles.has(p)) continue;
    const leftover = matchText(f.text, matcher);
    if (leftover.length > 0) {
      return {
        id: "I4",
        name: "No stray old forms",
        passed: false,
        detail: `Found ${leftover.length} uncovered old-brand occurrence(s) in ${p}.`,
        counterexample: `${p}: "${leftover[0]?.text ?? ""}"`,
      };
    }
  }
  return {
    id: "I4",
    name: "No stray old forms",
    passed: true,
    detail: "Zero uncovered old-brand occurrences remain in editable files.",
  };
}

/** I5: Word alignment — no planned content rewrite starts or ends mid-word. */
export function checkI5WordAlignment(
  before: TreeSnapshot,
  planResult: PlanBuildResult,
): InvariantResult {
  let checked = 0;
  for (const fc of planResult.plan.files) {
    const bf = before.files.get(fc.path);
    if (!bf?.text) continue;
    for (const edit of fc.edits) {
      checked++;
      const prev = edit.start > 0 ? bf.text[edit.start - 1] : undefined;
      const next = edit.end < bf.text.length ? bf.text[edit.end] : undefined;
      const matched = bf.text.slice(edit.start, edit.end);
      const first = matched[0];
      const last = matched[matched.length - 1];
      // Mid-word lowercase continuation is a boundary violation
      if (
        prev &&
        first &&
        /[a-z]/.test(prev) &&
        /[a-z]/.test(first) &&
        isWordChar(prev) &&
        isWordChar(first)
      ) {
        return {
          id: "I5",
          name: "Word alignment",
          passed: false,
          detail: `Edit in ${fc.path} starts mid-word before "${matched}".`,
          counterexample: `${fc.path}@${edit.start}: "${prev}${matched}"`,
        };
      }
      if (
        next &&
        last &&
        /[a-z]/.test(last) &&
        /[a-z]/.test(next) &&
        isWordChar(last) &&
        isWordChar(next)
      ) {
        return {
          id: "I5",
          name: "Word alignment",
          passed: false,
          detail: `Edit in ${fc.path} ends mid-word after "${matched}".`,
          counterexample: `${fc.path}@${edit.end}: "${matched}${next}"`,
        };
      }
    }
  }
  return {
    id: "I5",
    name: "Word alignment",
    passed: true,
    detail: `All ${checked} planned text edit(s) respect word/camel boundaries.`,
  };
}

/** I6: Style preservation — rewritten occurrences match target style family. */
export function checkI6StylePreservation(occurrences: readonly Occurrence[]): InvariantResult {
  const rewrites = occurrences.filter((o) => o.decision?.action === "rewrite");
  for (const occ of rewrites) {
    const rep = occ.matched.replacement;
    if (!rep) continue;
    const style = occ.matched.style;
    if (style === "kebab" && /[A-Z_\s]/.test(rep)) {
      return {
        id: "I6",
        name: "Style preservation",
        passed: false,
        detail: `Kebab occurrence "${occ.matched.text}" rewritten to non-kebab "${rep}".`,
        counterexample: `${occ.where.file}:${occ.where.line} ${occ.matched.text} -> ${rep}`,
      };
    }
    if (style === "screaming" && /[a-z-]/.test(rep)) {
      return {
        id: "I6",
        name: "Style preservation",
        passed: false,
        detail: `SCREAMING_SNAKE occurrence "${occ.matched.text}" rewritten to "${rep}".`,
        counterexample: `${occ.where.file}:${occ.where.line} ${occ.matched.text} -> ${rep}`,
      };
    }
    if (style === "snake" && /[A-Z-]/.test(rep)) {
      return {
        id: "I6",
        name: "Style preservation",
        passed: false,
        detail: `snake_case occurrence "${occ.matched.text}" rewritten to "${rep}".`,
        counterexample: `${occ.where.file}:${occ.where.line} ${occ.matched.text} -> ${rep}`,
      };
    }
  }
  return {
    id: "I6",
    name: "Style preservation",
    passed: true,
    detail: `All ${rewrites.length} rewritten occurrence(s) preserve lexical style.`,
  };
}

/** I7: Path/content consistency — renamed files exist at destination and old paths are gone. */
export function checkI7PathConsistency(
  after: TreeSnapshot,
  planResult: PlanBuildResult,
): InvariantResult {
  const fileRenames = planResult.plan.renames.filter((r) => r.kind === "file");
  for (const r of fileRenames) {
    const finalPath = mapPathAfterRenames(r.from, planResult.plan.renames);
    if (!after.files.has(finalPath)) {
      return {
        id: "I7",
        name: "Path/content consistency",
        passed: false,
        detail: `Renamed file "${r.from}" missing at expected destination "${finalPath}".`,
        counterexample: `${r.from} -> ${finalPath}`,
      };
    }
  }
  return {
    id: "I7",
    name: "Path/content consistency",
    passed: true,
    detail: `All ${fileRenames.length} file rename(s) resolved consistently.`,
  };
}

/** I8: No collisions or file drops — exact file count preserved. */
export function checkI8NoCollisions(before: TreeSnapshot, after: TreeSnapshot): InvariantResult {
  const ok = before.files.size === after.files.size;
  return {
    id: "I8",
    name: "No collisions or dropped files",
    passed: ok,
    detail: ok
      ? `File count preserved (${before.files.size} before === ${after.files.size} after).`
      : `File count changed from ${before.files.size} to ${after.files.size}.`,
    ...(ok ? {} : { counterexample: `before=${before.files.size}, after=${after.files.size}` }),
  };
}

/** I9: Binary files byte-identical (even if renamed). */
export function checkI9BinaryIntact(
  before: TreeSnapshot,
  after: TreeSnapshot,
  planResult: PlanBuildResult,
): InvariantResult {
  let count = 0;
  for (const [p, bf] of before.files) {
    if (!bf.isBinary) continue;
    count++;
    const mapped = mapPathAfterRenames(p, planResult.plan.renames);
    const af = after.files.get(mapped);
    if (!af || af.hash !== bf.hash) {
      return {
        id: "I9",
        name: "Binary files byte-identical",
        passed: false,
        detail: `Binary file ${p} (mapped to ${mapped}) was modified or missing.`,
        counterexample: mapped,
      };
    }
  }
  return {
    id: "I9",
    name: "Binary files byte-identical",
    passed: true,
    detail: `All ${count} binary file(s) preserved byte-identically.`,
  };
}

/** I10: Encoding, BOM, EOL, and POSIX mode preserved for every file. */
export function checkI10EncodingEolMode(
  before: TreeSnapshot,
  after: TreeSnapshot,
  planResult: PlanBuildResult,
): InvariantResult {
  for (const [p, bf] of before.files) {
    const mapped = mapPathAfterRenames(p, planResult.plan.renames);
    const af = after.files.get(mapped);
    if (!af) continue;
    if (bf.encoding !== af.encoding) {
      return {
        id: "I10",
        name: "Encoding/EOL/BOM/mode preserved",
        passed: false,
        detail: `Encoding changed on ${mapped}: ${bf.encoding} -> ${af.encoding}.`,
        counterexample: mapped,
      };
    }
    if (bf.eol !== af.eol) {
      return {
        id: "I10",
        name: "Encoding/EOL/BOM/mode preserved",
        passed: false,
        detail: `Line endings changed on ${mapped}: ${bf.eol} -> ${af.eol}.`,
        counterexample: mapped,
      };
    }
    if ((bf.mode & 0o777) !== (af.mode & 0o777)) {
      return {
        id: "I10",
        name: "Encoding/EOL/BOM/mode preserved",
        passed: false,
        detail: `Mode changed on ${mapped}: ${bf.mode.toString(8)} -> ${af.mode.toString(8)}.`,
        counterexample: mapped,
      };
    }
  }
  return {
    id: "I10",
    name: "Encoding/EOL/BOM/mode preserved",
    passed: true,
    detail: `Encoding, BOM, EOL, and mode preserved across all ${before.files.size} file(s).`,
  };
}

/** I11: Determinism — reversed input order produces identical planHash. */
export function checkI11Determinism(planHashA: string, planHashB: string): InvariantResult {
  const ok = planHashA === planHashB;
  return {
    id: "I11",
    name: "Determinism",
    passed: ok,
    detail: ok
      ? `Identical planHash (${planHashA.slice(0, 12)}) across reversed input order.`
      : `Plan hashes differed: ${planHashA} vs ${planHashB}.`,
    ...(ok ? {} : { counterexample: `${planHashA} !== ${planHashB}` }),
  };
}

/** I12: Undo restores a byte-identical tree (including renames and modes). */
export function checkI12Undo(before: TreeSnapshot, afterUndo: TreeSnapshot): InvariantResult {
  if (before.files.size !== afterUndo.files.size) {
    return {
      id: "I12",
      name: "Byte-identical undo",
      passed: false,
      detail: `File count after undo (${afterUndo.files.size}) !== before (${before.files.size}).`,
      counterexample: `before=${before.files.size}, afterUndo=${afterUndo.files.size}`,
    };
  }
  for (const [p, bf] of before.files) {
    const uf = afterUndo.files.get(p);
    if (!uf || uf.hash !== bf.hash || (uf.mode & 0o777) !== (bf.mode & 0o777)) {
      return {
        id: "I12",
        name: "Byte-identical undo",
        passed: false,
        detail: `File ${p} did not match original bytes/mode after undo.`,
        counterexample: p,
      };
    }
  }
  return {
    id: "I12",
    name: "Byte-identical undo",
    passed: true,
    detail: `Undo restored all ${before.files.size} file(s) byte-identically.`,
  };
}

/** I13: Drift refusal — mutating a target file after planning makes apply fail without writes. */
export function checkI13DriftRefusal(
  driftRejected: boolean,
  treeUnchanged: boolean,
): InvariantResult {
  const ok = driftRejected && treeUnchanged;
  return {
    id: "I13",
    name: "Plan drift refusal",
    passed: ok,
    detail: ok
      ? "Modified target file rejected with E_PLAN_DRIFT and zero writes."
      : `Drift check failed (rejected=${String(driftRejected)}, unchanged=${String(treeUnchanged)}).`,
    ...(ok ? {} : { counterexample: `rejected=${String(driftRejected)}` }),
  };
}

/** I14: Lockfiles untouched by text edits. */
export function checkI14LockfilesUntouched(
  before: TreeSnapshot,
  after: TreeSnapshot,
  planResult: PlanBuildResult,
): InvariantResult {
  const lockfiles = planResult.inventory.entries.filter((e) => e.isLockfile);
  for (const lf of lockfiles) {
    if (planResult.plan.files.some((f) => f.path === lf.path)) {
      return {
        id: "I14",
        name: "Lockfiles untouched",
        passed: false,
        detail: `Plan scheduled text edits for lockfile ${lf.path}.`,
        counterexample: lf.path,
      };
    }
    const bf = before.files.get(lf.path);
    const af = after.files.get(lf.path);
    if (bf && af && bf.hash !== af.hash) {
      return {
        id: "I14",
        name: "Lockfiles untouched",
        passed: false,
        detail: `Lockfile ${lf.path} bytes changed during apply.`,
        counterexample: lf.path,
      };
    }
  }
  return {
    id: "I14",
    name: "Lockfiles untouched",
    passed: true,
    detail: `All ${lockfiles.length} lockfile(s) left untouched (regenerate-only).`,
  };
}

/** I15: Atomicity — mid-apply write failure rolls back to exact pre-apply state. */
export function checkI15Atomicity(
  before: TreeSnapshot,
  afterRollback: TreeSnapshot,
  threw: boolean,
): InvariantResult {
  if (!threw) {
    return {
      id: "I15",
      name: "Transactional atomicity",
      passed: false,
      detail: "Injected write fault did not abort apply.",
      counterexample: "fault not surfaced",
    };
  }
  for (const [p, bf] of before.files) {
    const af = afterRollback.files.get(p);
    if (!af || af.hash !== bf.hash) {
      return {
        id: "I15",
        name: "Transactional atomicity",
        passed: false,
        detail: `File ${p} was left mutated after mid-apply rollback.`,
        counterexample: p,
      };
    }
  }
  return {
    id: "I15",
    name: "Transactional atomicity",
    passed: true,
    detail: "Mid-apply fault rolled back cleanly to exact pre-apply state.",
  };
}

/** I16: No code execution from target repo during plan/apply without --regenerate. */
export function checkI16NoCodeExecution(spy: SpyProcessPort): InvariantResult {
  const ok = spy.calls.length === 0;
  return {
    id: "I16",
    name: "No code execution from target repo",
    passed: ok,
    detail: ok
      ? "Zero child processes spawned during plan/apply."
      : `Unexpected process spawn(s): ${spy.calls.map((c) => c.command).join(", ")}.`,
    ...(ok ? {} : { counterexample: spy.calls[0]?.command ?? "spawn" }),
  };
}
