/**
 * Electron adapter (P4.04): electron-builder config (JSON/YAML) & package.json#build fields
 * (appId, productName, artifactName, protocols, publish/update feeds) + identity advisories.
 */
import { findNodeAtLocation } from "jsonc-parser";
import { parse as parseYaml } from "yaml";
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
  buildJsonStringNodeEdit,
  editJsonPathIfMatched,
  lineNumberAt,
  lineSnippetAt,
  parseJsoncTree,
} from "./json-helpers.js";

function isElectronBuilderFile(p: string): boolean {
  const base = p.slice(p.lastIndexOf("/") + 1).toLowerCase();
  return (
    base === "electron-builder.json" ||
    base === "electron-builder.json5" ||
    base === "electron-builder.jsonc" ||
    base === "electron-builder.yml" ||
    base === "electron-builder.yaml" ||
    base === "electron-builder.js" ||
    base === "electron-builder.cjs" ||
    base === "electron-builder.mjs" ||
    base === "electron-builder.ts" ||
    base === "electron-builder.config.js" ||
    base === "electron-builder.config.cjs" ||
    base === "electron-builder.config.mjs" ||
    base === "electron-builder.config.ts" ||
    base === "forge.config.js" ||
    base === "forge.config.cjs" ||
    base === "forge.config.mjs" ||
    base === "forge.config.ts"
  );
}

function isPackageJson(p: string): boolean {
  return p === "package.json" || p.endsWith("/package.json");
}

function isVendoredOrHidden(p: string): boolean {
  const first = p.split("/")[0] ?? "";
  if (first.startsWith(".") && first !== ".github") return true;
  return (
    p.startsWith("vendor/") ||
    p.startsWith("third_party/") ||
    p.includes("/vendor/") ||
    p.includes("/third_party/")
  );
}

function sortProjectPaths(paths: readonly string[]): string[] {
  return [...paths].sort((a, b) => {
    const av = isVendoredOrHidden(a) ? 1 : 0;
    const bv = isVendoredOrHidden(b) ? 1 : 0;
    if (av !== bv) return av - bv;
    const ad = a.split("/").length;
    const bd = b.split("/").length;
    if (ad !== bd) return ad - bd;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function hasElectronDep(pkgText: string): boolean {
  return (
    pkgText.includes('"electron"') ||
    pkgText.includes('"electron-builder"') ||
    pkgText.includes('"@electron-forge/')
  );
}

export const electronAdapter: AdapterHook = {
  id: "electron",

  async detect(vfs: FileSystem, files: readonly string[]): Promise<AdapterDetection | null> {
    const builderFiles = sortProjectPaths(files.filter(isElectronBuilderFile));
    const evidence: string[] = [...builderFiles];

    const pkgFiles = sortProjectPaths(files.filter(isPackageJson)).slice(0, 50);
    for (const pkgPath of pkgFiles) {
      if (!(await vfs.exists(pkgPath))) continue;
      const decoded = decodeBytes(await vfs.readBytes(pkgPath));
      if (decoded.text && hasElectronDep(decoded.text)) {
        evidence.push(`${pkgPath}#electron`);
      }
    }

    if (evidence.length === 0) return null;
    return {
      adapterId: "electron",
      confidence: builderFiles.length > 0 ? 0.98 : 0.85,
      evidence: evidence.slice(0, 10),
      suggestedPresets: ["node-monorepo", "electron"],
    };
  },

  async roles(_vfs: FileSystem, files: readonly string[]): Promise<readonly AdapterFileRole[]> {
    return files
      .filter(isElectronBuilderFile)
      .map((path) => ({ path, role: "electron-builder", adapterId: "electron" }));
  },

  async structuredEdits(ctx: AdapterEditContext): Promise<readonly AdapterStructuredEdit[]> {
    if (ctx.role !== "electron-builder") return [];
    if (!ctx.filePath.endsWith(".json") && !ctx.filePath.endsWith(".jsonc")) {
      return [];
    }
    const root = parseJsoncTree(ctx.content);
    if (!root) return [];

    const edits: AdapterStructuredEdit[] = [];

    for (const [pathParts, surface, action, reason] of [
      [["appId"], "bundle-id", "rewrite", "Electron application bundle ID"],
      [["productName"], "display-name", "rewrite", "Electron product display name"],
      [["artifactName"], "identifier", "rewrite", "Electron artifact filename template"],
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

    // protocols[].schemes[] -> url-scheme
    const protocolsNode = findNodeAtLocation(root, ["protocols"]);
    if (protocolsNode?.type === "array" && protocolsNode.children) {
      protocolsNode.children.forEach((proto, idx) => {
        const schemesNode = findNodeAtLocation(proto, ["schemes"]);
        if (schemesNode?.type === "array" && schemesNode.children) {
          schemesNode.children.forEach((schemeNode, sIdx) => {
            const ed = buildJsonStringNodeEdit({
              node: schemeNode,
              content: ctx.content,
              from: ctx.from,
              to: ctx.to,
              surface: "url-scheme",
              structuredPath: `protocols[${idx}].schemes[${sIdx}]`,
              action: "rewrite",
              reason: "Electron custom URL protocol scheme",
            });
            if (ed) edits.push(ed);
          });
        }
      });
    }

    // publish -> update-feed (always routed to review so auto-updater never points to wrong channel)
    const publishNode = findNodeAtLocation(root, ["publish"]);
    const publishItems =
      publishNode?.type === "array"
        ? (publishNode.children ?? [])
        : publishNode?.type === "object"
          ? [publishNode]
          : [];
    publishItems.forEach((pub, idx) => {
      for (const field of ["url", "repo", "owner", "bucket"] as const) {
        const ed = editJsonPathIfMatched({
          root: pub,
          path: [field],
          content: ctx.content,
          from: ctx.from,
          to: ctx.to,
          surface: "update-feed",
          action: "review",
          reason: `Electron publish[${idx}].${field} controls auto-updates and signing`,
        });
        if (ed) edits.push(ed);
      }
    });

    return edits;
  },

  async advisorySignals(vfs: FileSystem, files: readonly string[]) {
    const signals: { advisoryId: string; file: string; line: number; snippet: string }[] = [];

    const scanConfigText = (
      f: string,
      text: string,
      parsedObj: Record<string, unknown> | null,
    ): void => {
      const appIdIdx = text.indexOf("appId");
      if (parsedObj?.appId || appIdIdx >= 0) {
        const offset = Math.max(0, appIdIdx);
        signals.push({
          advisoryId: "bundle-identity",
          file: f,
          line: lineNumberAt(text, offset),
          snippet: lineSnippetAt(text, offset),
        });
      }

      const protoIdx = text.indexOf("protocols");
      if (parsedObj?.protocols || protoIdx >= 0) {
        const offset = Math.max(0, protoIdx);
        signals.push({
          advisoryId: "url-scheme",
          file: f,
          line: lineNumberAt(text, offset),
          snippet: lineSnippetAt(text, offset),
        });
      }

      const pubIdx = text.indexOf("publish");
      const notarizeIdx = text.search(/\b(notarize|hardenedRuntime|appleTeamId|cscLink)\b/);
      if (parsedObj?.publish || pubIdx >= 0 || notarizeIdx >= 0) {
        const offset = pubIdx >= 0 ? pubIdx : Math.max(0, notarizeIdx);
        signals.push({
          advisoryId: "update-feed-and-signing",
          file: f,
          line: lineNumberAt(text, offset),
          snippet: lineSnippetAt(text, offset),
        });
      }
    };

    for (const f of sortProjectPaths(files.filter(isElectronBuilderFile))) {
      if (!(await vfs.exists(f))) continue;
      const decoded = decodeBytes(await vfs.readBytes(f));
      if (!decoded.text) continue;
      const text = decoded.text;

      let parsedObj: Record<string, unknown> | null = null;
      if (f.endsWith(".yml") || f.endsWith(".yaml") || f.endsWith(".json")) {
        try {
          const val: unknown =
            f.endsWith(".yml") || f.endsWith(".yaml") ? parseYaml(text) : JSON.parse(text);
          if (val && typeof val === "object") parsedObj = val as Record<string, unknown>;
        } catch {
          // fallback to text scan
        }
      }

      scanConfigText(f, text, parsedObj);
    }

    // Also inspect workspace package.json files with an inline Electron `"build"` section
    for (const pkgPath of sortProjectPaths(files.filter(isPackageJson)).slice(0, 50)) {
      if (!(await vfs.exists(pkgPath))) continue;
      const decoded = decodeBytes(await vfs.readBytes(pkgPath));
      if (!decoded.text || !hasElectronDep(decoded.text)) continue;
      let parsedBuild: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = JSON.parse(decoded.text);
        if (
          parsed &&
          typeof parsed === "object" &&
          "build" in parsed &&
          parsed.build &&
          typeof parsed.build === "object"
        ) {
          parsedBuild = parsed.build as Record<string, unknown>;
        }
      } catch {
        continue;
      }
      if (parsedBuild) {
        scanConfigText(pkgPath, decoded.text, parsedBuild);
      }
    }

    return signals;
  },
};
