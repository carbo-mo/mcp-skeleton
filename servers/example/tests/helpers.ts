import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MemoryAuditSink } from "@mcp-skeleton/core";
import { createServer } from "../src/server.js";
import { MockExampleClient } from "../src/clients/example/mock.js";
import type { ToolDeps } from "../src/tools/types.js";

/** Spin up the server (mock client unless given) and connect a real MCP client over an in-memory transport. */
export async function connect(deps: Partial<Omit<ToolDeps, "audit">> = {}) {
  const audit = new MemoryAuditSink();
  const server = createServer({ client: new MockExampleClient(), apiName: "Example API", ...deps, audit });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    return { res, data: res.structuredContent as any };
  };
  return { client, audit, call, close: () => client.close() };
}

export function errorOf(res: { content?: unknown; isError?: boolean }): { kind: string; message: string } {
  const text = (res.content as Array<{ type: string; text: string }>)[0]!.text;
  return JSON.parse(text).error;
}
