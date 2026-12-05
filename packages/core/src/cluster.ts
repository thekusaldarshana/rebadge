/**
 * Clustering, durable pattern-based decisions, stale detection, and review explanations (P1.09, P7.03).
 */
import { compileGlob } from "./glob.js";
import { shortHash } from "./hash.js";
import type { Decision, DecisionAction, Occurrence, SurfaceId } from "./occurrence.js";

export interface ClusterExplanation {
  readonly suggestedAction: DecisionAction;
  readonly confidence: number;
  readonly summary: string;
  readonly consequenceIfWrong: string;
  readonly ownershipCue: "likely-external" | "likely-internal" | "ambiguous";
}

export interface Cluster {
  readonly id: string;
  readonly surface: SurfaceId;
  readonly matchedText: string;
  readonly normalizedPattern: string;
  readonly action: DecisionAction;
  readonly occurrenceIds: readonly string[];
  readonly files: readonly string[];
  readonly sampleSnippets: readonly {
    readonly file: string;
    readonly line: number;
    readonly snippet: string;
  }[];
  readonly explanation: ClusterExplanation;
}

export interface RecordedDecisionMatch {
  readonly surface?: SurfaceId;
  readonly pattern?: string;
  readonly text?: string;
  readonly path?: string;
}

export interface RecordedDecision {
  readonly cluster?: string;
  readonly match?: RecordedDecisionMatch;
  readonly action: Exclude<DecisionAction, "review">;
  readonly reason: string;
  readonly by: string;
  readonly evidence?: string;
}

export interface StaleDecision {
  readonly index: number;
  readonly decision: RecordedDecision;
  readonly reason: string;
}

/**
 * Compute deterministic cluster ID independent of file offsets or file paths.
 */
export function computeClusterId(
  surface: SurfaceId,
  matchedText: string,
  normalizedPattern: string,
): string {
  return `c_${shortHash(`${surface}\0${matchedText}\0${normalizedPattern}`, 10)}`;
}

/**
 * Generate a clear explanation with confidence and consequence for a cluster.
 */
export function buildClusterExplanation(
  surface: SurfaceId,
  normalizedPattern: string,
  occurrenceCount: number,
  fileCount: number,
  isReferenceLike: boolean,
): ClusterExplanation {
  if (
    isReferenceLike ||
    normalizedPattern.startsWith("http://") ||
    normalizedPattern.startsWith("https://")
  ) {
    return {
      suggestedAction: "protect",
      confidence: 0.9,
      summary: `${occurrenceCount} occurrence(s) in ${fileCount} file(s) matching "${normalizedPattern}" look like an external reference.`,
      consequenceIfWrong:
        "Rewriting an external URL, domain, or email can break links, issue trackers, or point to nonexistent hosts.",
      ownershipCue: "likely-external",
    };
  }
  if (normalizedPattern.startsWith("email:")) {
    return {
      suggestedAction: "protect",
      confidence: 0.88,
      summary: `${occurrenceCount} occurrence(s) in ${fileCount} file(s) reference email "${normalizedPattern}".`,
      consequenceIfWrong:
        "Rewriting an email address may route contact/security reports to an unowned mailbox.",
      ownershipCue: "likely-external",
    };
  }
  return {
    suggestedAction: "rewrite",
    confidence: 0.72,
    summary: `${occurrenceCount} occurrence(s) in ${fileCount} file(s) on surface "${surface}" (${normalizedPattern}).`,
    consequenceIfWrong:
      "Leaving an internal symbol unrewritten leaks the old brand; rewriting an external key may break external integrations.",
    ownershipCue: "ambiguous",
  };
}

/**
 * Group occurrences into deterministic clusters ranked by risk and occurrence count.
 */
export function buildClusters(occurrences: readonly Occurrence[]): readonly Cluster[] {
  const groups = new Map<string, Occurrence[]>();

  for (const occ of occurrences) {
    const cid = computeClusterId(occ.surface, occ.matched.text, occ.context.normalizedPattern);
    const list = groups.get(cid);
    if (list) {
      list.push(occ);
    } else {
      groups.set(cid, [occ]);
    }
  }

  const clusters: Cluster[] = [];
  for (const [id, list] of groups.entries()) {
    const first = list[0];
    if (!first) continue;

    const filesSet = new Set<string>();
    const samples: { file: string; line: number; snippet: string }[] = [];
    let hasReview = false;
    let hasProtect = false;

    const sorted = [...list].sort(
      (a, b) =>
        (a.where.file < b.where.file ? -1 : a.where.file > b.where.file ? 1 : 0) ||
        a.where.byteStart - b.where.byteStart,
    );

    for (const occ of sorted) {
      filesSet.add(occ.where.file);
      if (occ.decision?.action === "review") hasReview = true;
      if (occ.decision?.action === "protect") hasProtect = true;
      if (samples.length < 5) {
        samples.push({
          file: occ.where.file,
          line: occ.where.line,
          snippet: occ.context.snippet,
        });
      }
    }

    const action: DecisionAction = hasReview ? "review" : hasProtect ? "protect" : "rewrite";
    const files = [...filesSet].sort();

    clusters.push({
      id,
      surface: first.surface,
      matchedText: first.matched.text,
      normalizedPattern: first.context.normalizedPattern,
      action,
      occurrenceIds: sorted.map((o) => o.id),
      files,
      sampleSnippets: samples,
      explanation: buildClusterExplanation(
        first.surface,
        first.context.normalizedPattern,
        sorted.length,
        files.length,
        first.context.isReferenceLike,
      ),
    });
  }

  // Deterministic ordering: review first, then occurrence count desc, then cluster ID asc
  return clusters.sort((a, b) => {
    const aRev = a.action === "review" ? 0 : 1;
    const bRev = b.action === "review" ? 0 : 1;
    if (aRev !== bRev) return aRev - bRev;
    if (b.occurrenceIds.length !== a.occurrenceIds.length) {
      return b.occurrenceIds.length - a.occurrenceIds.length;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function decisionMatchesOccurrence(
  decision: RecordedDecision,
  occ: Occurrence,
  clusterId: string,
): boolean {
  if (decision.cluster !== undefined && decision.cluster === clusterId) {
    return true;
  }
  const m = decision.match;
  if (!m) return false;
  if (m.surface !== undefined && m.surface !== occ.surface) return false;
  if (m.text !== undefined && m.text !== occ.matched.text) return false;
  if (m.path !== undefined) {
    const pathGlob = compileGlob(m.path);
    if (!pathGlob(occ.where.file)) return false;
  }
  if (m.pattern !== undefined) {
    const patGlob = compileGlob(m.pattern);
    if (!patGlob(occ.context.normalizedPattern) && !occ.context.lineText.includes(m.pattern)) {
      return false;
    }
  }
  return (
    m.surface !== undefined ||
    m.text !== undefined ||
    m.path !== undefined ||
    m.pattern !== undefined
  );
}

/**
 * Apply persisted decisions (cluster-targeted or pattern-targeted) over evaluated occurrences.
 * Decisions survive offset shifts and file moves because they match by cluster hash or pattern.
 */
export function applyRecordedDecisions(
  occurrences: readonly Occurrence[],
  decisions: readonly RecordedDecision[],
): {
  readonly occurrences: readonly Occurrence[];
  readonly stale: readonly StaleDecision[];
} {
  const hitCounts = Array.from({ length: decisions.length }, () => 0);

  const updated = occurrences.map((occ) => {
    const cid = computeClusterId(occ.surface, occ.matched.text, occ.context.normalizedPattern);
    let winningIdx = -1;
    for (let i = 0; i < decisions.length; i++) {
      const dec = decisions[i];
      if (!dec) continue;
      if (decisionMatchesOccurrence(dec, occ, cid)) {
        hitCounts[i] = (hitCounts[i] ?? 0) + 1;
        winningIdx = i;
      }
    }

    if (winningIdx !== -1) {
      const winner = decisions[winningIdx];
      if (winner) {
        const isAgent = winner.by.startsWith("agent:");
        const newDecision: Decision = {
          action: winner.action,
          source: {
            kind: isAgent ? "agent-decision" : "user-decision",
            ref: winner.cluster ?? winner.match?.pattern ?? `decision:${winningIdx}`,
          },
          reason: winner.reason,
        };
        return { ...occ, clusterId: cid, decision: newDecision };
      }
    }

    return { ...occ, clusterId: cid };
  });

  const stale: StaleDecision[] = [];
  for (let i = 0; i < decisions.length; i++) {
    const dec = decisions[i];
    if (dec && (hitCounts[i] ?? 0) === 0) {
      stale.push({
        index: i,
        decision: dec,
        reason: "Decision matched 0 occurrences in the current tree.",
      });
    }
  }

  return { occurrences: updated, stale };
}
