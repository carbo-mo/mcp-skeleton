#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadServerConfig } from "./config.js";
import { buildClient, buildServer, log } from "./bootstrap.js";

async function main(): Promise<void> {
  const cfg = loadServerConfig();
  const server = buildServer(cfg, buildClient(cfg));
  await server.connect(new StdioServerTransport());
  log(`ready (client=${cfg.API_CLIENT}, transport=stdio)`);
}

main().catch((err) => {
  log(`fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
