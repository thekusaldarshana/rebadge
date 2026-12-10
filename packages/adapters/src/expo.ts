/**
 * Expo / React Native adapter (P4.05): app.json, eas.json, Info.plist, AndroidManifest.xml, build.gradle.
 * Rewrites bundle identifiers/schemes/display names while protecting external EAS projectIds.
 */
import {
  decodeBytes,
  type AdapterDetection,
  type AdapterEditContext,
  type AdapterFileRole,
  type AdapterHook,
  type AdapterStructuredEdit,
  type FileSystem,
} from "@rebadge/engine";
import {
  editJsonPathIfMatched,
  lineNumberAt,
  lineSnippetAt,
  parseJsoncTree,
} from "./json-helpers.js";

function isExpoAppJson(p: string): boolean {
  return p === "app.json" || p.endsWith("/app.json");
}

function isExpoDynamicConfig(p: string): boolean {
  const base = p.slice(p.lastIndexOf("/") + 1).toLowerCase();
  return (
    base === "app.config.ts" ||
    base === "app.config.js" ||
    base === "app.config.cjs" ||
    base === "app.config.mjs"
  );
}

function isEasJson(p: string): boolean {
  return p === "eas.json" || p.endsWith("/eas.json");
}

function isNativeManifest(p: string): boolean {
  return (
    p.endsWith("/Info.plist") ||
    p.endsWith("/AndroidManifest.xml") ||
    p.endsWith("/build.gradle") ||
    p.endsWith("/build.gradle.kts")
  );
}

export const expoAdapter: AdapterHook = {
  id: "expo",

  async detect(vfs: FileSystem, files: readonly string[]): Promise<AdapterDetection | null> {
    const evidence: string[] = [];
    for (const f of files.filter(isExpoAppJson)) {
      if (!(await vfs.exists(f))) continue;
      const decoded = decodeBytes(await vfs.readBytes(f));
      if (decoded.text?.includes('"expo"')) {
        evidence.push(f);
      }
    }
    for (const f of files.filter(isExpoDynamicConfig)) {
      if (!(await vfs.exists(f))) continue;
      const decoded = decodeBytes(await vfs.readBytes(f));
      if (
        decoded.text &&
        (decoded.text.includes("expo") ||
          decoded.text.includes("bundleIdentifier") ||
          decoded.text.includes("ExpoConfig"))
      ) {
        evidence.push(f);
      }
    }
    for (const f of files.filter(isEasJson)) {
      evidence.push(f);
    }
    if (evidence.length === 0) return null;
    return {
      adapterId: "expo",
      confidence: 0.95,
      evidence,
      suggestedPresets: ["node-monorepo", "expo"],
    };
  },

  async roles(_vfs: FileSystem, files: readonly string[]): Promise<readonly AdapterFileRole[]> {
    const out: AdapterFileRole[] = [];
    for (const f of files) {
      if (isExpoAppJson(f)) out.push({ path: f, role: "expo-app-config", adapterId: "expo" });
      else if (isEasJson(f)) out.push({ path: f, role: "expo-eas-config", adapterId: "expo" });
      else if (isNativeManifest(f))
        out.push({ path: f, role: "native-manifest", adapterId: "expo" });
    }
    return out;
  },

  async structuredEdits(ctx: AdapterEditContext): Promise<readonly AdapterStructuredEdit[]> {
    const root = parseJsoncTree(ctx.content);
    if (!root) return [];
    const edits: AdapterStructuredEdit[] = [];

    if (ctx.role === "expo-app-config") {
      for (const [pathParts, surface, action, reason] of [
        [["expo", "name"], "display-name", "rewrite", "Expo app display name"],
        [["expo", "slug"], "identifier", "rewrite", "Expo app slug"],
        [["expo", "scheme"], "url-scheme", "rewrite", "Expo deep-link URL scheme"],
        [["expo", "ios", "bundleIdentifier"], "bundle-id", "rewrite", "iOS bundleIdentifier"],
        [["expo", "android", "package"], "bundle-id", "rewrite", "Android application package"],
        [
          ["expo", "extra", "eas", "projectId"],
          "ci-secret",
          "protect",
          "External EAS project ID — never auto-rewrite",
        ],
      ] as const) {
        const ed = editJsonPathIfMatched({
          root,
          path: pathParts,
          content: ctx.content,
          from: ctx.from,
          to: ctx.to,
          surface,
          action,
          reason,
        });
        if (ed) edits.push(ed);
      }
    }

    if (ctx.role === "expo-eas-config") {
      for (const pathParts of [
        ["submit", "production", "ios", "ascAppId"],
        ["submit", "production", "ios", "appleTeamId"],
      ] as const) {
        const ed = editJsonPathIfMatched({
          root,
          path: pathParts,
          content: ctx.content,
          from: ctx.from,
          to: ctx.to,
          surface: "ci-secret",
          action: "protect",
          reason: "External App Store Connect / EAS identifier",
        });
        if (ed) edits.push(ed);
      }
    }

    return edits;
  },

  surfaceHint(occ, role) {
    if (role !== "native-manifest") return undefined;
    const line = occ.context.lineText;
    if (
      line.includes("CFBundleIdentifier") ||
      line.includes("applicationId") ||
      line.includes("package=")
    ) {
      return "bundle-id";
    }
    if (line.includes("CFBundleURLSchemes") || line.includes("android:scheme")) {
      return "url-scheme";
    }
    return undefined;
  },

  async advisorySignals(vfs: FileSystem, files: readonly string[]) {
    const signals: { advisoryId: string; file: string; line: number; snippet: string }[] = [];
    for (const f of files.filter((p) => isExpoAppJson(p) || isExpoDynamicConfig(p))) {
      if (!(await vfs.exists(f))) continue;
      const decoded = decodeBytes(await vfs.readBytes(f));
      if (!decoded.text) continue;
      const text = decoded.text;

      const checks: readonly [RegExp, string][] = isExpoDynamicConfig(f)
        ? [
            [/\bbundleIdentifier\b/, "bundle-identity"],
            [/\bpackage\s*:/, "bundle-identity"],
            [/\bscheme\s*:/, "url-scheme"],
            [/\bprojectId\s*:/, "update-feed-and-signing"],
          ]
        : [
            [/bundleIdentifier/, "bundle-identity"],
            [/"package"/, "bundle-identity"],
            [/"scheme"/, "url-scheme"],
            [/"projectId"/, "update-feed-and-signing"],
          ];

      for (const [re, advId] of checks) {
        const idx = text.search(re);
        if (idx >= 0) {
          signals.push({
            advisoryId: advId,
            file: f,
            line: lineNumberAt(text, idx),
            snippet: lineSnippetAt(text, idx),
          });
        }
      }
    }
    return signals;
  },
};
