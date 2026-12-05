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
    base === "electron-builder.yaml"
  );
}

export const electronAdapter: AdapterHook = {
  id: "electron",

  async detect(vfs: FileSystem, files: readonly string[]): Promise<AdapterDetection | null> {
    const builderFiles = files.filter(isElectronBuilderFile);
    const evidence: string[] = [...builderFiles];

    if (files.includes("package.json") && (await vfs.exists("package.json"))) {
      const decoded = decodeBytes(await vfs.readBytes("package.json"));
      if (
        decoded.text &&
        (decoded.text.includes('"electron"') || decoded.text.includes('"electron-builder"'))
      ) {
        evidence.push("package.json#electron");
      }
    }

    if (evidence.length === 0) return null;
    return {
      adapterId: "electron",
      confidence: builderFiles.length > 0 ? 0.98 : 0.85,
      evidence,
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
    for (const f of files.filter(isElectronBuilderFile)) {
      if (!(await vfs.exists(f))) continue;
      const decoded = decodeBytes(await vfs.readBytes(f));
      if (!decoded.text) continue;
      const text = decoded.text;

      let parsedObj: Record<string, unknown> | null = null;
      try {
        const val: unknown =
          f.endsWith(".yml") || f.endsWith(".yaml") ? parseYaml(text) : JSON.parse(text);
        if (val && typeof val === "object") parsedObj = val as Record<string, unknown>;
      } catch {
        // fallback to line scans
      }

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
      if (parsedObj?.publish || pubIdx >= 0) {
        const offset = Math.max(0, pubIdx);
        signals.push({
          advisoryId: "update-feed-and-signing",
          file: f,
          line: lineNumberAt(text, offset),
          snippet: lineSnippetAt(text, offset),
        });
      }
    }
    return signals;
  },
};
