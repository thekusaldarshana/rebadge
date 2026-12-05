/**
 * Node / npm / pnpm / yarn / TypeScript monorepo adapter (P4.02, P4.03).
 * Handles package.json fields, workspace scope consistency, tsconfig paths, and lockfile staleness checks.
 */
import { findNodeAtLocation } from "jsonc-parser";
import { compileMatcher, matchText } from "@rebadge/core";
import {
  decodeBytes,
  type AdapterCheckResult,
  type AdapterDetection,
  type AdapterEditContext,
  type AdapterFileRole,
  type AdapterHook,
  type AdapterStructuredEdit,
  type FileSystem,
} from "@rebadge/engine";
import { buildJsonStringNodeEdit, editJsonPathIfMatched, parseJsoncTree } from "./json-helpers.js";

function isPackageJson(p: string): boolean {
  return p === "package.json" || p.endsWith("/package.json");
}

function isTsConfig(p: string): boolean {
  const base = p.slice(p.lastIndexOf("/") + 1);
  return base === "tsconfig.json" || (base.startsWith("tsconfig.") && base.endsWith(".json"));
}

const LOCKFILE_NAMES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
]);

function isLockfilePath(p: string): boolean {
  const base = p.slice(p.lastIndexOf("/") + 1);
  return LOCKFILE_NAMES.has(base);
}

export const nodeAdapter: AdapterHook = {
  id: "node",

  async detect(_vfs: FileSystem, files: readonly string[]): Promise<AdapterDetection | null> {
    const evidence: string[] = [];
    const hasPkg = files.some(isPackageJson);
    const hasPnpmWs = files.includes("pnpm-workspace.yaml");
    const hasTsConfig = files.some(isTsConfig);

    if (!hasPkg) return null;
    evidence.push("package.json");
    if (hasPnpmWs) evidence.push("pnpm-workspace.yaml");
    if (hasTsConfig) evidence.push("tsconfig.json");

    return {
      adapterId: "node",
      confidence: 0.98,
      evidence,
      suggestedPresets: ["node-monorepo"],
    };
  },

  async roles(_vfs: FileSystem, files: readonly string[]): Promise<readonly AdapterFileRole[]> {
    const out: AdapterFileRole[] = [];
    for (const f of files) {
      if (isPackageJson(f)) {
        out.push({ path: f, role: "package-manifest", adapterId: "node" });
      } else if (isTsConfig(f)) {
        out.push({ path: f, role: "tsconfig", adapterId: "node" });
      } else if (f === "pnpm-workspace.yaml" || f === ".npmrc") {
        out.push({ path: f, role: "workspace-config", adapterId: "node" });
      }
    }
    return out;
  },

  async structuredEdits(ctx: AdapterEditContext): Promise<readonly AdapterStructuredEdit[]> {
    if (ctx.role !== "package-manifest") return [];
    const root = parseJsoncTree(ctx.content);
    if (!root) return [];

    const edits: AdapterStructuredEdit[] = [];

    // 1. Primary package identity fields -> rewrite
    for (const [field, surface] of [
      [["name"], "package-name"],
      [["productName"], "display-name"],
      [["description"], "prose"],
    ] as const) {
      const ed = editJsonPathIfMatched({
        root,
        path: field,
        content: ctx.content,
        from: ctx.from,
        to: ctx.to,
        surface,
        action: "rewrite",
        reason: `Node manifest field ${field.join(".")}`,
      });
      if (ed) edits.push(ed);
    }

    // 2. External metadata URLs -> review (never silently rewrite upstream links)
    for (const pathParts of [
      ["homepage"],
      ["repository"],
      ["repository", "url"],
      ["bugs"],
      ["bugs", "url"],
    ] as const) {
      const ed = editJsonPathIfMatched({
        root,
        path: pathParts,
        content: ctx.content,
        from: ctx.from,
        to: ctx.to,
        surface: "url-external",
        action: "review",
        reason: `External URL in package.json#${pathParts.join(".")}`,
      });
      if (ed) edits.push(ed);
    }

    // 3. Author attribution -> protect by default
    for (const pathParts of [["author"], ["author", "name"], ["author", "email"]] as const) {
      const ed = editJsonPathIfMatched({
        root,
        path: pathParts,
        content: ctx.content,
        from: ctx.from,
        to: ctx.to,
        surface: "attribution",
        action: "protect",
        reason: "Upstream author attribution in package.json",
      });
      if (ed) edits.push(ed);
    }

    // 4. `bin` object keys & values -> rewrite
    const binNode = findNodeAtLocation(root, ["bin"]);
    if (binNode?.type === "string") {
      const ed = buildJsonStringNodeEdit({
        node: binNode,
        content: ctx.content,
        from: ctx.from,
        to: ctx.to,
        surface: "package-name",
        structuredPath: "bin",
        action: "rewrite",
      });
      if (ed) edits.push(ed);
    } else if (binNode?.type === "object" && binNode.children) {
      for (const prop of binNode.children) {
        const keyNode = prop.children?.[0];
        const valNode = prop.children?.[1];
        if (keyNode) {
          const ke = buildJsonStringNodeEdit({
            node: keyNode,
            content: ctx.content,
            from: ctx.from,
            to: ctx.to,
            surface: "package-name",
            structuredPath: `bin.${String(keyNode.value)}`,
            action: "rewrite",
          });
          if (ke) edits.push(ke);
        }
        if (valNode) {
          const ve = buildJsonStringNodeEdit({
            node: valNode,
            content: ctx.content,
            from: ctx.from,
            to: ctx.to,
            surface: "path-segment",
            structuredPath: `bin.${String(keyNode?.value ?? "")}`,
            action: "rewrite",
          });
          if (ve) edits.push(ve);
        }
      }
    }

    // 5. Dependencies: rewrite workspace:* and same-scope internal package keys; route third-party deps to review
    for (const depSection of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ] as const) {
      const sectionNode = findNodeAtLocation(root, [depSection]);
      if (sectionNode?.type !== "object" || !sectionNode.children) continue;
      for (const prop of sectionNode.children) {
        const keyNode = prop.children?.[0];
        const valNode = prop.children?.[1];
        if (!keyNode || typeof keyNode.value !== "string") continue;
        const valStr = typeof valNode?.value === "string" ? valNode.value : "";
        const isWorkspaceDep =
          valStr.startsWith("workspace:") ||
          valStr.startsWith("file:") ||
          valStr.startsWith("link:");
        const ed = buildJsonStringNodeEdit({
          node: keyNode,
          content: ctx.content,
          from: ctx.from,
          to: ctx.to,
          surface: "package-name",
          structuredPath: `${depSection}.${keyNode.value}`,
          action: isWorkspaceDep ? "rewrite" : "review",
          reason: isWorkspaceDep
            ? "Internal workspace package dependency"
            : "External dependency referencing brand name — confirm ownership",
        });
        if (ed) edits.push(ed);
      }
    }

    return edits;
  },

  async checks(
    vfs: FileSystem,
    files: readonly string[],
    from,
    _to,
  ): Promise<readonly AdapterCheckResult[]> {
    const results: AdapterCheckResult[] = [];
    const matcher = compileMatcher(from);

    // Check 1: Workspace manifest consistency (no stale @old/* workspace deps left in package.json)
    const pkgFiles = files.filter(isPackageJson);
    let staleWorkspaceDeps = 0;
    for (const pkgPath of pkgFiles) {
      if (!(await vfs.exists(pkgPath))) continue;
      const decoded = decodeBytes(await vfs.readBytes(pkgPath));
      if (!decoded.text) continue;
      const root = parseJsoncTree(decoded.text);
      if (!root) continue;

      for (const sec of ["dependencies", "devDependencies", "peerDependencies"] as const) {
        const node = findNodeAtLocation(root, [sec]);
        if (node?.type !== "object" || !node.children) continue;
        for (const prop of node.children) {
          const keyNode = prop.children?.[0];
          const valNode = prop.children?.[1];
          if (typeof keyNode?.value === "string" && typeof valNode?.value === "string") {
            if (
              valNode.value.startsWith("workspace:") &&
              matchText(keyNode.value, matcher).length > 0
            ) {
              staleWorkspaceDeps++;
              results.push({
                id: "node.workspace-scope-consistency",
                passed: false,
                file: pkgPath,
                message: `Workspace dependency "${keyNode.value}" in ${pkgPath} still references old brand.`,
              });
            }
          }
        }
      }
    }
    if (staleWorkspaceDeps === 0 && pkgFiles.length > 0) {
      results.push({
        id: "node.workspace-scope-consistency",
        passed: true,
        message: `All ${pkgFiles.length} package.json workspace manifest(s) have consistent scopes.`,
      });
    }

    // Check 2: Stale lockfile detection (P4.03)
    const lockfiles = files.filter(isLockfilePath);
    for (const lf of lockfiles) {
      if (!(await vfs.exists(lf))) continue;
      const decoded = decodeBytes(await vfs.readBytes(lf));
      if (!decoded.text) continue;
      const hasOldBrand = matchText(decoded.text.slice(0, 64_000), matcher).length > 0;
      results.push({
        id: "node.lockfile-freshness",
        passed: !hasOldBrand,
        file: lf,
        message: hasOldBrand
          ? `Lockfile "${lf}" still contains old brand references; regenerate via \`rebadge apply --regenerate\` or package manager install.`
          : `Lockfile "${lf}" has no stale brand references.`,
      });
    }

    return results;
  },
};
