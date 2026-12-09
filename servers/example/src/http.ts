#!/usr/bin/env node
// Streamable HTTP entrypoint (stateless): a fresh MCP server + transport per request.
// Binds to localhost only; expose it through a tunnel or reverse proxy.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadServerConfig } from "./config.js";
import { buildClient, buildServer, log } from "./bootstrap.js";

const PORT = Number(process.env.PORT ?? 8001);
const HOST = process.env.HOST ?? "127.0.0.1";
const MCP_PATH = "/mcp";

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function main(): Promise<void> {
  const cfg = loadServerConfig();
  const client = buildClient(cfg);

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path === "/health" && req.method === "GET") return sendJson(res, 200, { ok: true });
    if (path !== MCP_PATH) return sendJson(res, 404, { error: "not found" });
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      return sendJson(res, 405, {
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed (stateless server)" },
        id: null,
      });
    }

    const server = buildServer(cfg, client);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  };

  createServer((req, res) => {
    handle(req, res).catch((err) => {
      log(`request error: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) {
        sendJson(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
      }
    });
  }).listen(PORT, HOST, () => {
    log(`ready (client=${cfg.API_CLIENT}, transport=http, url=http://${HOST}:${PORT}${MCP_PATH})`);
  });
}

main().catch((err) => {
  log(`fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
