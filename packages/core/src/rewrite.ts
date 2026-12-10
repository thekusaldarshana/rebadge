/**
 * Pure `rewriteText` facade and core algebraic invariant checks (P1.10, plans/03-domain-model.md).
 */
import { classifyContext } from "./classifier.js";
import {
  applyRecordedDecisions,
  buildClusters,
  type Cluster,
  type RecordedDecision,
  type StaleDecision,
} from "./cluster.js";
import { compileMatcher, matchText, type ExactOverride } from "./matcher.js";
import { normalizeBrandSpec, type BrandSpec, type BrandSpecInput } from "./name.js";
import { createOccurrence, type FileKind, type Occurrence } from "./occurrence.js";
import { compilePolicy, evaluatePolicy, type PolicyRule, type PolicyWarning } from "./policy.js";
import {
  adjustEnglishArticleEdit,
  applyTextEdits,
  computeReplacement,
  detectBrandCollisions,
  type CollisionReport,
  type TextEdit,
} from "./substitute.js";
import { assignSurface, compileSurfaceCatalog, type SurfaceCatalog } from "./surface.js";

export interface RewriteTextOptions {
  readonly from: BrandSpecInput | BrandSpec;
  readonly to: BrandSpecInput | BrandSpec;
  readonly file?: string;
  readonly fileKind?: FileKind;
  readonly overrides?: readonly ExactOverride[];
  readonly surfaceCatalog?: SurfaceCatalog;
  readonly policyRules?: readonly PolicyRule[];
  readonly decisions?: readonly RecordedDecision[];
  readonly allowOpenReview?: boolean;
}

export interface RewriteTextResult {
  readonly output: string;
  readonly edits: readonly TextEdit[];
  readonly occurrences: readonly Occurrence[];
  readonly clusters: readonly Cluster[];
  readonly staleDecisions: readonly StaleDecision[];
  readonly collisions: CollisionReport;
  readonly policyWarnings: readonly PolicyWarning[];
}

function isBrandSpec(spec: BrandSpecInput | BrandSpec): spec is BrandSpec {
  return (
    typeof spec.name !== "string" &&
    typeof spec.name.display === "string" &&
    typeof spec.name.joined === "string" &&
    spec.name.extras !== undefined &&
    Array.isArray(spec.aliases) &&
    spec.extras !== undefined &&
    spec.joinedPolicy !== undefined
  );
}

function ensureBrandSpec(spec: BrandSpecInput | BrandSpec): BrandSpec {
  if (isBrandSpec(spec)) {
    return spec;
  }
  return normalizeBrandSpec(spec);
}

const MINIMAL_SURFACE_CATALOG: SurfaceCatalog = {
  version: 1,
  defaultSurface: "identifier",
  surfaces: [
    { id: "identifier", description: "Generic identifier", defaultAction: "rewrite" },
    { id: "url-external", description: "External URL reference", defaultAction: "review" },
    { id: "email", description: "Email address", defaultAction: "review" },
    { id: "prose", description: "Documentation prose", defaultAction: "rewrite" },
    { id: "comment", description: "Code comment", defaultAction: "rewrite" },
  ],
  rules: [
    { surface: "url-external", priority: 100, roles: ["url-host", "url-path"] },
    { surface: "email", priority: 100, roles: ["email"] },
    { surface: "comment", priority: 50, roles: ["comment"] },
    { surface: "prose", priority: 50, roles: ["prose"] },
  ],
};

/**
 * Pure end-to-end single-document rebrand facade used by unit tests, property tests, and callers.
 */
export function rewriteText(text: string, options: RewriteTextOptions): RewriteTextResult {
  const from = ensureBrandSpec(options.from);
  const to = ensureBrandSpec(options.to);
  const file = options.file ?? "input.txt";
  const fileKind = options.fileKind ?? "code";
  const overrides = options.overrides ?? [];

  const matcher = compileMatcher(from, overrides);
  const collisions = detectBrandCollisions(from, to, overrides);
  const surfaceCatalog = compileSurfaceCatalog(options.surfaceCatalog ?? MINIMAL_SURFACE_CATALOG);
  const policy = compilePolicy(options.policyRules ?? [], surfaceCatalog);

  const rawMatches = matchText(text, matcher);
  const initialOccurrences: Occurrence[] = rawMatches.map((m) => {
    const context = classifyContext(text, m.charStart, m.charEnd, fileKind, "content");
    const surface = assignSurface(
      { file, locationKind: "content", matchedText: m.text, context },
      surfaceCatalog,
    );
    const sub = computeReplacement(m, to, overrides, context.role);
    const occ = createOccurrence({
      kind: "content",
      file,
      match: m,
      replacement: sub.replacement,
      context,
      surface,
    });
    const evalResult = evaluatePolicy(occ, policy);
    return { ...occ, decision: evalResult.decision };
  });

  const { occurrences, stale } = applyRecordedDecisions(
    initialOccurrences,
    options.decisions ?? [],
  );
  const clusters = buildClusters(occurrences);

  const edits: TextEdit[] = [];
  let minStart = 0;
  for (const occ of occurrences) {
    if (occ.decision?.action === "rewrite" && occ.matched.replacement !== occ.matched.text) {
      const baseEdit: TextEdit = {
        start: occ.where.charStart,
        end: occ.where.charEnd,
        replacement: occ.matched.replacement,
        occurrenceId: occ.id,
      };
      const adjusted = adjustEnglishArticleEdit(
        text,
        baseEdit,
        occ.matched.text,
        occ.context.role,
        minStart,
      );
      edits.push(adjusted);
      minStart = Math.max(minStart, adjusted.end);
    } else {
      minStart = Math.max(minStart, occ.where.charEnd);
    }
  }

  const output = applyTextEdits(text, edits);

  return {
    output,
    edits,
    occurrences,
    clusters,
    staleDecisions: stale,
    collisions,
    policyWarnings: policy.warnings,
  };
}

/**
 * Pure algebraic invariant check (I1): planning/rewriting on output yields zero new rewrites
 * when brands do not self-overlap.
 */
export function checkTextIdempotence(
  text: string,
  options: RewriteTextOptions,
): { readonly ok: boolean; readonly remainingEdits: number } {
  const first = rewriteText(text, options);
  if (first.collisions.selfOverlap) {
    return { ok: true, remainingEdits: 0 };
  }
  const second = rewriteText(first.output, options);
  return {
    ok: second.edits.length === 0,
    remainingEdits: second.edits.length,
  };
}

/**
 * Pure algebraic invariant check (I3): every protected occurrence remains byte-identical in output.
 */
export function checkProtectedSpansIntact(
  before: string,
  result: RewriteTextResult,
): { readonly ok: boolean; readonly violatedId?: string } {
  // Reconstruct offsets after applying edits
  let delta = 0;
  const editsByStart = [...result.edits].sort((a, b) => a.start - b.start);
  let editIdx = 0;

  for (const occ of result.occurrences) {
    while (editIdx < editsByStart.length) {
      const e = editsByStart[editIdx];
      if (!e || e.end > occ.where.charStart) break;
      delta += e.replacement.length - (e.end - e.start);
      editIdx += 1;
    }
    if (occ.decision?.action === "protect") {
      const originalSlice = before.slice(occ.where.charStart, occ.where.charEnd);
      const afterSlice = result.output.slice(
        occ.where.charStart + delta,
        occ.where.charEnd + delta,
      );
      if (originalSlice !== afterSlice) {
        return { ok: false, violatedId: occ.id };
      }
    }
  }
  return { ok: true };
}
