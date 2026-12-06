/**
 * MCP stdio server runner and in-memory test session helper (P7.05, P7.08).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TOOL_VERSION } from "@rebadge/engine";
import { createRebadgeMcpServer, type RebadgeMcpServerOptions } from "./server.js";

/**
 * Start the rebadge MCP server over stdio bound to `cwd`.
 */
export async function startMcpServer(cwd: string): Promise<void> {
  const server = createRebadgeMcpServer({ cwd });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export interface InMemoryMcpSession {
  readonly server: McpServer;
  readonly client: Client;
  callJsonTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{
    readonly isError: boolean;
    readonly rawBytes: number;
    readonly json: Record<string, unknown>;
  }>;
  close(): Promise<void>;
}

/**
 * Connect an in-process MCP Client to a fresh rebadge MCP Server over `InMemoryTransport`
 * for deterministic conformance tests and scripted-agent evaluations (P7.05, P7.08).
 */
export async function createInMemoryMcpSession(
  options: RebadgeMcpServerOptions,
): Promise<InMemoryMcpSession> {
  const server = createRebadgeMcpServer(options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "rebadge-scripted-agent", version: TOOL_VERSION });
  await client.connect(clientTransport);

  return {
    server,
    client,
    async callJsonTool(name, args) {
      const res = await client.callTool({ name, arguments: args });
      const content = Array.isArray(res.content) ? res.content : [];
      const firstText = content.find((c): c is { type: "text"; text: string } => c.type === "text");
      const raw = firstText?.text ?? "{}";
      return {
        isError: Boolean(res.isError),
        rawBytes: Buffer.byteLength(raw, "utf8"),
        json: JSON.parse(raw) as Record<string, unknown>,
      };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}
