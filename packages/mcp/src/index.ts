/**
 * @rebadge/mcp — Public exports for the rebadge MCP server (P7.05).
 */
export const MCP_VERSION = "0.1.0";

export { findNearestClusterIds } from "./helpers.js";
export {
  createInMemoryMcpSession,
  createRebadgeMcpServer,
  startMcpServer,
  type InMemoryMcpSession,
  type RebadgeMcpServerOptions,
} from "./server.js";
