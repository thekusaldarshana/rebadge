/**
 * Preset registry, inheritance resolution, and deterministic merging (P3.03).
 */
import {
  canonicalJson,
  RebadgeError,
  sha256Hex,
  type FileKind,
  type PolicyRule,
  type SurfaceCatalog,
  type SurfaceDefinition,
  type SurfaceRule,
} from "@rebadge/core";
import { ADVISORY_CATALOG, type AdvisoryCatalogEntry } from "./advisories.js";
import {
  BASE_PRESET,
  type AdapterRoleSpec,
  type LockfileEntry,
  type PresetBundle,
} from "./base.js";
import {
  CARGO_PRESET,
  DOCKER_PRESET,
  ELECTRON_PRESET,
  EXPO_PRESET,
  GITHUB_ACTIONS_PRESET,
  NODE_MONOREPO_PRESET,
  OSS_ATTRIBUTION_PRESET,
  PYTHON_PRESET,
} from "./ecosystems.js";

const BUILTIN_PRESETS: ReadonlyMap<string, PresetBundle> = new Map([
  [BASE_PRESET.id, BASE_PRESET],
  [OSS_ATTRIBUTION_PRESET.id, OSS_ATTRIBUTION_PRESET],
  [NODE_MONOREPO_PRESET.id, NODE_MONOREPO_PRESET],
  [ELECTRON_PRESET.id, ELECTRON_PRESET],
  [EXPO_PRESET.id, EXPO_PRESET],
  [DOCKER_PRESET.id, DOCKER_PRESET],
  [GITHUB_ACTIONS_PRESET.id, GITHUB_ACTIONS_PRESET],
  [PYTHON_PRESET.id, PYTHON_PRESET],
  [CARGO_PRESET.id, CARGO_PRESET],
]);

export interface ResolvedPresetData {
  readonly presetIds: readonly string[];
  readonly presetHashes: Readonly<Record<string, string>>;
  readonly ignoreGlobs: readonly string[];
  readonly binaryExtensions: ReadonlySet<string>;
  readonly fileKindByExtension: Readonly<Record<string, FileKind>>;
  readonly generatedGlobs: readonly string[];
  readonly generatedMarkers: readonly string[];
  readonly lockfiles: readonly LockfileEntry[];
  readonly surfaceCatalog: SurfaceCatalog;
  readonly policyRules: readonly PolicyRule[];
  readonly adapterRoles: readonly AdapterRoleSpec[];
  readonly advisories: readonly AdvisoryCatalogEntry[];
}

export function listBuiltinPresets(): readonly PresetBundle[] {
  return [...BUILTIN_PRESETS.values()];
}

export function getBuiltinPreset(id: string): PresetBundle | undefined {
  return BUILTIN_PRESETS.get(id);
}

/**
 * Resolve a list of preset IDs (plus optional local preset bundles) with deterministic
 * topological inheritance and SHA-256 hashes per preset.
 */
export function resolvePresets(
  presetIds: readonly string[],
  localPresets: readonly PresetBundle[] = [],
): ResolvedPresetData {
  const registry = new Map<string, PresetBundle>(BUILTIN_PRESETS);
  for (const local of localPresets) {
    registry.set(local.id, local);
  }

  const ordered: PresetBundle[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new RebadgeError({
        code: "E_CONFIG_INVALID",
        message: `Circular preset inheritance detected involving "${id}".`,
        remediation: "Remove the cycle from preset `extends` declarations.",
      });
    }
    const bundle = registry.get(id);
    if (!bundle) {
      throw new RebadgeError({
        code: "E_PRESET_NOT_FOUND",
        message: `Unknown preset "${id}".`,
        remediation: `Use one of the built-in presets (${[...BUILTIN_PRESETS.keys()].join(", ")}) or define a local preset.`,
      });
    }
    visiting.add(id);
    for (const parent of bundle.extends ?? []) {
      visit(parent);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(bundle);
  };

  // Always include base first
  visit("base");
  for (const id of presetIds) {
    visit(id);
  }

  const presetHashes: Record<string, string> = {};
  const ignoreSet = new Set<string>();
  const binaryExtSet = new Set<string>();
  const fileKindByExtension: Record<string, FileKind> = {};
  const generatedGlobsSet = new Set<string>();
  const generatedMarkersSet = new Set<string>();
  const lockfileByGlob = new Map<string, LockfileEntry>();
  const surfaceById = new Map<string, SurfaceDefinition>();
  const surfaceRules: SurfaceRule[] = [];
  const policyRules: PolicyRule[] = [];
  const adapterRoles: AdapterRoleSpec[] = [];
  const enabledAdvisories = new Set<string>();

  for (const bundle of ordered) {
    presetHashes[bundle.id] = sha256Hex(canonicalJson(bundle)).slice(0, 16);
    for (const g of bundle.ignoreGlobs ?? []) ignoreSet.add(g);
    for (const ext of bundle.binaryExtensions ?? []) binaryExtSet.add(ext.toLowerCase());
    if (bundle.fileKindByExtension) {
      Object.assign(fileKindByExtension, bundle.fileKindByExtension);
    }
    for (const g of bundle.generatedGlobs ?? []) generatedGlobsSet.add(g);
    for (const m of bundle.generatedMarkers ?? []) generatedMarkersSet.add(m);
    for (const lf of bundle.lockfiles ?? []) lockfileByGlob.set(lf.glob, lf);
    for (const s of bundle.surfaces ?? []) surfaceById.set(s.id, s);
    for (const sr of bundle.surfaceRules ?? []) surfaceRules.push(sr);
    for (const pr of bundle.policyRules ?? []) policyRules.push(pr);
    for (const ar of bundle.adapterRoles ?? []) adapterRoles.push(ar);
    for (const adv of bundle.advisoriesEnabled ?? []) enabledAdvisories.add(adv);
  }

  const advisories = ADVISORY_CATALOG.filter((a) => enabledAdvisories.has(a.id));

  return {
    presetIds: ordered.map((b) => b.id),
    presetHashes,
    ignoreGlobs: [...ignoreSet],
    binaryExtensions: binaryExtSet,
    fileKindByExtension,
    generatedGlobs: [...generatedGlobsSet],
    generatedMarkers: [...generatedMarkersSet],
    lockfiles: [...lockfileByGlob.values()],
    surfaceCatalog: {
      version: 1,
      defaultSurface: "identifier",
      surfaces: [...surfaceById.values()],
      rules: surfaceRules,
    },
    policyRules,
    adapterRoles,
    advisories,
  };
}
