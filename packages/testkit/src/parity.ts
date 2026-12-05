/**
 * Universal Differential Parity Harness (P5.04, plans/11-testing-and-conformance.md).
 * Compares a reference rebranded tree against `rebadge`'s output and classifies every difference
 * as `improvement`, `config-gap`, or `bug` using a versioned golden difference list.
 */
import type { TreeSnapshot } from "./invariants.js";

export type ParityClassification = "improvement" | "config-gap" | "bug";

export interface GoldenParityRule {
  readonly path: string;
  readonly classification: Exclude<ParityClassification, "bug">;
  readonly rationale: string;
}

export interface ParityDiff {
  readonly path: string;
  readonly kind: "only-in-reference" | "only-in-actual" | "content-diff";
  readonly classification: ParityClassification;
  readonly rationale: string;
}

export interface ParityReport {
  readonly totalFilesCompared: number;
  readonly identicalFiles: number;
  readonly diffs: readonly ParityDiff[];
  readonly bugs: number;
  readonly configGaps: number;
  readonly improvements: number;
  readonly passed: boolean;
}

/**
 * Compare a reference tree against an actual rebadge output tree.
 * Any unexplained difference is classified as `bug` unless matched by `goldenRules`.
 */
export function compareParityTrees(
  reference: TreeSnapshot,
  actual: TreeSnapshot,
  goldenRules: readonly GoldenParityRule[] = [],
): ParityReport {
  const ruleByPath = new Map(goldenRules.map((r) => [r.path, r]));
  const allPaths = new Set([...reference.files.keys(), ...actual.files.keys()]);
  const sortedPaths = [...allPaths].sort();

  const diffs: ParityDiff[] = [];
  let identicalFiles = 0;

  for (const p of sortedPaths) {
    const refFile = reference.files.get(p);
    const actFile = actual.files.get(p);

    if (refFile && actFile && refFile.hash === actFile.hash) {
      identicalFiles++;
      continue;
    }

    const kind: ParityDiff["kind"] = !refFile
      ? "only-in-actual"
      : !actFile
        ? "only-in-reference"
        : "content-diff";

    const golden = ruleByPath.get(p);
    if (golden) {
      diffs.push({
        path: p,
        kind,
        classification: golden.classification,
        rationale: golden.rationale,
      });
    } else {
      diffs.push({
        path: p,
        kind,
        classification: "bug",
        rationale: "Unexplained difference between reference output and rebadge output.",
      });
    }
  }

  const bugs = diffs.filter((d) => d.classification === "bug").length;
  const configGaps = diffs.filter((d) => d.classification === "config-gap").length;
  const improvements = diffs.filter((d) => d.classification === "improvement").length;

  return {
    totalFilesCompared: sortedPaths.length,
    identicalFiles,
    diffs,
    bugs,
    configGaps,
    improvements,
    passed: bugs === 0,
  };
}
