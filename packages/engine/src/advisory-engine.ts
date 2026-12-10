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

function isVendoredOrHiddenPath(filePath: string): boolean {
  const norm = filePath.replaceAll("\\", "/");
  const firstSeg = norm.split("/")[0] ?? "";
  if (firstSeg.startsWith(".") && firstSeg !== ".github" && firstSeg !== ".changeset") {
    return true;
  }
  return (
    norm.startsWith("vendor/") ||
    norm.startsWith("third_party/") ||
    norm.includes("/vendor/") ||
    norm.includes("/third_party/")
  );
}

function isNamedBrandVisualAsset(filePath: string): boolean {
  const base = filePath.slice(filePath.lastIndexOf("/") + 1).toLowerCase();
  return (
    base.includes("logo") ||
    base.includes("icon") ||
    base.includes("brand") ||
    base.includes("favicon") ||
    base.includes("splash") ||
    base.includes("banner") ||
    base.includes("wordmark")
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
      rank: number;
    }[] = [];

    // 1. Surface-triggered evidence (highest relevance: actual brand matches)
    if (entry.triggerSurfaces && entry.triggerSurfaces.length > 0) {
      for (const surface of entry.triggerSurfaces) {
        const occs = [...(bySurface.get(surface) ?? [])].sort((a, b) => {
          const av = isVendoredOrHiddenPath(a.where.file) ? 1 : 0;
          const bv = isVendoredOrHiddenPath(b.where.file) ? 1 : 0;
          if (av !== bv) return av - bv;
          return a.where.file < b.where.file
            ? -1
            : a.where.file > b.where.file
              ? 1
              : a.where.line - b.where.line;
        });
        for (const occ of occs.slice(0, 12)) {
          evidence.push({
            file: occ.where.file,
            line: occ.where.line,
            snippet: occ.context.snippet,
            occurrenceIds: [occ.id],
            rank: isVendoredOrHiddenPath(occ.where.file) ? 3 : 0,
          });
        }
      }
    }

    // 2. Adapter signals
    const signals = [...(signalsById.get(entry.id) ?? [])].sort((a, b) => {
      const av = isVendoredOrHiddenPath(a.file) ? 1 : 0;
      const bv = isVendoredOrHiddenPath(b.file) ? 1 : 0;
      if (av !== bv) return av - bv;
      return a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line;
    });
    for (const sig of signals.slice(0, 12)) {
      evidence.push({
        file: sig.file,
        line: sig.line,
        snippet: sig.snippet,
        occurrenceIds: [],
        rank: isVendoredOrHiddenPath(sig.file) ? 3 : 1,
      });
    }

    // 3. Special catalog triggers
    if (entry.id === "binary-brand-assets") {
      const coveredOccIds = new Set<string>();
      const matchedAssetFiles = new Set<string>();
      for (const item of evidence) {
        matchedAssetFiles.add(item.file);
        for (const id of item.occurrenceIds) coveredOccIds.add(id);
      }
      // Flag any SVG occurrence not already captured by the svg-asset surface trigger
      for (const occ of input.occurrences) {
        if (
          occ.where.file.toLowerCase().endsWith(".svg") &&
          occ.surface !== "svg-asset" &&
          !coveredOccIds.has(occ.id)
        ) {
          matchedAssetFiles.add(occ.where.file);
          evidence.push({
            file: occ.where.file,
            line: occ.where.line,
            snippet: `SVG text match ("${occ.matched.text}") — review visual layout/kerning`,
            occurrenceIds: [occ.id],
            rank: isVendoredOrHiddenPath(occ.where.file) ? 3 : 0,
          });
        }
      }
      for (const item of input.inventory) {
        if (isBinaryBrandAssetPath(item.path) && !matchedAssetFiles.has(item.path)) {
          const rank = isVendoredOrHiddenPath(item.path)
            ? 4
            : isNamedBrandVisualAsset(item.path)
              ? 1
              : 2;
          evidence.push({
            file: item.path,
            line: 0,
            snippet: `Binary/vector brand asset (${item.size} bytes)`,
            occurrenceIds: [],
            rank,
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
            rank: isVendoredOrHiddenPath(item.path) ? 3 : 1,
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
          rank: isVendoredOrHiddenPath(step.path) ? 3 : 0,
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
          rank: 0,
        });
      }
    }

    if (entry.triggerOnPublishManifest && input.hasPublishManifest) {
      evidence.push({
        file: "package.json",
        line: 0,
        snippet: "Publishable package manifest detected.",
        occurrenceIds: [],
        rank: 0,
      });
    }

    const shouldEmit = entry.triggerAlways === true || evidence.length > 0;
    if (!shouldEmit) continue;

    // Deduplicate, rank by relevance then path/line, merge occurrenceIds per (file, line > 0), and cap at 12
    const sortedEvidence = evidence.sort(
      (a, b) => a.rank - b.rank || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line),
    );
    const mergedByKey = new Map<
      string,
      { file: string; line: number; snippet: string; occurrenceIds: string[] }
    >();
    for (const e of sortedEvidence) {
      const key = e.line > 0 ? `${e.file}:${e.line}` : `${e.file}:0:${e.snippet}`;
      const existing = mergedByKey.get(key);
      if (existing) {
        for (const id of e.occurrenceIds) {
          if (!existing.occurrenceIds.includes(id)) {
            existing.occurrenceIds.push(id);
          }
        }
      } else {
        mergedByKey.set(key, {
          file: e.file,
          line: e.line,
          snippet: e.snippet,
          occurrenceIds: [...e.occurrenceIds],
        });
      }
    }
    const dedupedEvidence = [...mergedByKey.values()].slice(0, 12);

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
