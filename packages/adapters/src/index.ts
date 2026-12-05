/**
 * @rebadge/adapters — Built-in ecosystem adapters (Phase 4, plans/06-ecosystem-adapters.md).
 * All adapters operate strictly over VFS ports and emit structured edits + advisory signals.
 */
import type { AdapterHook } from "@rebadge/engine";
import { dockerAdapter } from "./docker.js";
import { electronAdapter } from "./electron.js";
import { expoAdapter } from "./expo.js";
import { githubActionsAdapter } from "./github-actions.js";
import { nodeAdapter } from "./node.js";

export { dockerAdapter } from "./docker.js";
export { electronAdapter } from "./electron.js";
export { expoAdapter } from "./expo.js";
export { githubActionsAdapter } from "./github-actions.js";
export { nodeAdapter } from "./node.js";
export * from "./json-helpers.js";

export const ALL_ADAPTERS: readonly AdapterHook[] = [
  nodeAdapter,
  electronAdapter,
  expoAdapter,
  dockerAdapter,
  githubActionsAdapter,
];
