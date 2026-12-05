/**
 * Data-driven Advisory Engine (P4.07, P4.08, P4.10, plans/07-advisories.md).
 * Evaluates enabled advisory definitions over occurrences, inventory, adapter signals,
 * regenerate steps, and stale decisions, then merges user acknowledgements.
 */
import type { Occurrence, StaleDecision } from "@rebadge/core";
import type {
  Advisory,
  AdvisoryCatalogEntry,
  DecisionsFile,
  RegenerateStep,
} from "@rebadge/presets";
import type { InventoryEntry } from "./inventory.js";

export interface AdapterAdvisorySignal {
  readonly advisoryId: string;
  readonly file: string;
  readonly line: number;
  readonly snippet: string;
}

export interface EvaluateAdvisoriesInput {
  readonly catalog: readonly AdvisoryCatalogEntry[];
  readonly occurrences: readonly Occurrence[];
  readonly inventory: readonly InventoryEntry[];
  readonly regenerateSteps: readonly RegenerateStep[];
  readonly staleDecisions: readonly StaleDecision[];
  readonly adapterSignals: readonly AdapterAdvisorySignal[];
  readonly acknowledgements: DecisionsFile["acknowledgements"];
  readonly hasPublishManifest?: boolean;
}

const BINARY_ASSET_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".icns",
  ".svg",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
]);

function isBinaryBrandAssetPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";
  if (!BINARY_ASSET_EXTENSIONS.has(ext)) return false;
  return (
    lower.includes("logo") ||
    lower.includes("icon") ||
    lower.includes("brand") ||
    lower.includes("favicon") ||
    lower.includes("splash") ||
    lower.includes("banner") ||
    lower.includes("assets/")
  );
}

/**
 * Evaluate all enabled advisories deterministically and return sorted Advisory objects.
 */
export function evaluateAdvisories(input: EvaluateAdvisoriesInput): readonly Advisory[] {
  const ackMap = new Map(input.acknowledgements.map((a) => [a.advisoryId, a]));

  // Group occurrences by surface
  const bySurface = new Map<string, Occurrence[]>();
  for (const occ of input.occurrences) {
    const list = bySurface.get(occ.surface);
    if (list) list.push(occ);
    else bySurface.set(occ.surface, [occ]);
  }

  // Group adapter signals by advisoryId
  const signalsById = new Map<string, AdapterAdvisorySignal[]>();
  for (const sig of input.adapterSignals) {
    const list = signalsById.get(sig.advisoryId);
    if (list) list.push(sig);
    else signalsById.set(sig.advisoryId, [sig]);
  }

  const emitted: Advisory[] = [];

  for (const entry of input.catalog) {
    const evidence: {
      file: string;
      line: number;
      snippet: string;
      occurrenceIds: string[];
    }[] = [];

    // 1. Surface-triggered evidence
    if (entry.triggerSurfaces && entry.triggerSurfaces.length > 0) {
      for (const surface of entry.triggerSurfaces) {
        const occs = bySurface.get(surface) ?? [];
        for (const occ of occs.slice(0, 10)) {
          evidence.push({
            file: occ.where.file,
            line: occ.where.line,
            snippet: occ.context.snippet,
            occurrenceIds: [occ.id],
          });
        }
      }
    }

    // 2. Adapter signals
    const signals = signalsById.get(entry.id) ?? [];
    for (const sig of signals.slice(0, 10)) {
      evidence.push({
        file: sig.file,
        line: sig.line,
        snippet: sig.snippet,
        occurrenceIds: [],
      });
    }

    // 3. Special catalog triggers
    if (entry.id === "binary-brand-assets") {
      for (const item of input.inventory) {
        if (isBinaryBrandAssetPath(item.path)) {
          evidence.push({
            file: item.path,
            line: 0,
            snippet: `Binary/vector brand asset (${item.size} bytes)`,
            occurrenceIds: [],
          });
        }
      }
      // Flag any SVG file containing brand occurrences (rewritten as text AND needs visual review)
      for (const occ of input.occurrences) {
        if (occ.where.file.toLowerCase().endsWith(".svg")) {
          evidence.push({
            file: occ.where.file,
            line: occ.where.line,
            snippet: `SVG text match ("${occ.matched.text}") — review visual layout/kerning`,
            occurrenceIds: [occ.id],
          });
        }
      }
    }

    if (entry.id === "generated-files") {
      for (const item of input.inventory) {
        if (item.isGenerated || item.skipReason === "generated" || item.skipReason === "minified") {
          evidence.push({
            file: item.path,
            line: 0,
            snippet: `Skipped ${item.skipReason ?? "generated"} file (${item.size} bytes)`,
            occurrenceIds: [],
          });
        }
      }
    }

    if (entry.triggerOnRegenerate && input.regenerateSteps.length > 0) {
      for (const step of input.regenerateSteps) {
        evidence.push({
          file: step.path,
          line: 0,
          snippet: `${step.command} ${step.args.join(" ")} — ${step.reason}`,
          occurrenceIds: [],
        });
      }
    }

    if (entry.triggerOnStaleDecisions && input.staleDecisions.length > 0) {
      for (const stale of input.staleDecisions) {
        evidence.push({
          file: ".rebadge/decisions.jsonc",
          line: 0,
          snippet: stale.reason,
          occurrenceIds: [],
        });
      }
    }

    if (entry.triggerOnPublishManifest && input.hasPublishManifest) {
      evidence.push({
        file: "package.json",
        line: 0,
        snippet: "Publishable package manifest detected.",
        occurrenceIds: [],
      });
    }

    const shouldEmit = entry.triggerAlways === true || evidence.length > 0;
    if (!shouldEmit) continue;

    // Deduplicate & cap evidence deterministically
    const seenEvidence = new Set<string>();
    const dedupedEvidence = evidence
      .filter((e) => {
        const key = `${e.file}:${e.line}:${e.snippet}`;
        if (seenEvidence.has(key)) return false;
        seenEvidence.add(key);
        return true;
      })
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))
      .slice(0, 12);

    const ack = ackMap.get(entry.id);
    emitted.push({
      id: entry.id,
      severity: entry.severity,
      needsHuman: entry.needsHuman,
      title: entry.title,
      summary: entry.summary,
      why: entry.why,
      evidence: dedupedEvidence,
      remediation: entry.remediation.map((r) => ({ ...r })),
      autofix: entry.autofix,
      status: ack ? "acknowledged" : "open",
      ...(ack ? { acknowledgedReason: ack.reason, acknowledgedBy: ack.by } : {}),
    });
  }

  const severityRank: Record<Advisory["severity"], number> = {
    action: 0,
    warn: 1,
    info: 2,
  };

  return emitted.sort((a, b) => {
    const sr = severityRank[a.severity] - severityRank[b.severity];
    if (sr !== 0) return sr;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
