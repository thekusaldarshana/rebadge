/**
 * Pure data-driven surface assignment (P1.07, plans/03-domain-model.md).
 * Surfaces and their mapping rules live in data catalogs (presets), never in hardcoded switch statements.
 */
import { compileGlobList, type GlobMatcher } from "./glob.js";
import type {
  ContextRole,
  DecisionAction,
  FileKind,
  LocationKind,
  OccurrenceContext,
  SurfaceId,
} from "./occurrence.js";

export interface SurfaceRule {
  readonly surface: SurfaceId;
  readonly priority: number;
  readonly locationKinds?: readonly LocationKind[];
  readonly pathGlobs?: readonly string[];
  readonly fileKinds?: readonly FileKind[];
  readonly roles?: readonly ContextRole[];
  readonly patternPrefixes?: readonly string[];
  readonly linePatterns?: readonly string[];
  readonly matchedPatterns?: readonly string[];
  readonly referenceLike?: boolean;
}

export interface SurfaceDefinition {
  readonly id: SurfaceId;
  readonly description: string;
  readonly defaultAction: DecisionAction;
  readonly advisoryIds?: readonly string[];
}

export interface SurfaceCatalog {
  readonly version: number;
  readonly defaultSurface: SurfaceId;
  readonly surfaces: readonly SurfaceDefinition[];
  readonly rules: readonly SurfaceRule[];
}

interface CompiledSurfaceRule {
  readonly rule: SurfaceRule;
  readonly pathMatcher: GlobMatcher | undefined;
  readonly lineRegexes: readonly RegExp[];
  readonly matchedRegexes: readonly RegExp[];
}

export interface CompiledSurfaceCatalog {
  readonly catalog: SurfaceCatalog;
  readonly byId: ReadonlyMap<SurfaceId, SurfaceDefinition>;
  readonly compiledRules: readonly CompiledSurfaceRule[];
}

export interface SurfaceAssignmentInput {
  readonly file: string;
  readonly locationKind: LocationKind;
  readonly matchedText: string;
  readonly context: OccurrenceContext;
  readonly adapterHint?: SurfaceId;
}

/**
 * Compile a data-driven SurfaceCatalog for fast per-occurrence evaluation.
 */
export function compileSurfaceCatalog(catalog: SurfaceCatalog): CompiledSurfaceCatalog {
  const byId = new Map<SurfaceId, SurfaceDefinition>();
  for (const def of catalog.surfaces) {
    byId.set(def.id, def);
  }

  const sortedRules = [...catalog.rules].sort((a, b) => b.priority - a.priority);
  const compiledRules: CompiledSurfaceRule[] = sortedRules.map((rule) => ({
    rule,
    pathMatcher:
      rule.pathGlobs && rule.pathGlobs.length > 0 ? compileGlobList(rule.pathGlobs) : undefined,
    lineRegexes: (rule.linePatterns ?? []).map((p) => new RegExp(p)),
    matchedRegexes: (rule.matchedPatterns ?? []).map((p) => new RegExp(p)),
  }));

  return { catalog, byId, compiledRules };
}

/**
 * Assign a SurfaceId from adapter hint + data catalog rules.
 */
export function assignSurface(
  input: SurfaceAssignmentInput,
  compiled: CompiledSurfaceCatalog,
): SurfaceId {
  if (input.adapterHint !== undefined && input.adapterHint.length > 0) {
    return input.adapterHint;
  }

  const normFile = input.file.replaceAll("\\", "/");

  for (const entry of compiled.compiledRules) {
    const { rule } = entry;
    if (rule.locationKinds && !rule.locationKinds.includes(input.locationKind)) continue;
    if (rule.fileKinds && !rule.fileKinds.includes(input.context.fileKind)) continue;
    if (rule.roles && !rule.roles.includes(input.context.role)) continue;
    if (
      rule.patternPrefixes &&
      rule.patternPrefixes.length > 0 &&
      !rule.patternPrefixes.some((prefix) => input.context.normalizedPattern.startsWith(prefix))
    ) {
      continue;
    }
    if (rule.referenceLike !== undefined && rule.referenceLike !== input.context.isReferenceLike) {
      continue;
    }
    if (entry.pathMatcher && !entry.pathMatcher(normFile)) continue;
    if (
      entry.lineRegexes.length > 0 &&
      !entry.lineRegexes.some((re) => re.test(input.context.lineText))
    ) {
      continue;
    }
    if (
      entry.matchedRegexes.length > 0 &&
      !entry.matchedRegexes.some((re) => re.test(input.matchedText))
    ) {
      continue;
    }
    return rule.surface;
  }

  return compiled.catalog.defaultSurface;
}
