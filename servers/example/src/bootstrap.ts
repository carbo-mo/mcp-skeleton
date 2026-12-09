import {
  ApiKeyProvider,
  BasicAuthProvider,
  ClientCredentialsProvider,
  HttpClient,
  NoAuthProvider,
  NullAuditSink,
  StaticTokenProvider,
  StderrAuditSink,
  type TokenProvider,
} from "@mcp-skeleton/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { fromRoot, type ServerConfig } from "./config.js";
import { createServer } from "./server.js";
import { MockExampleClient } from "./clients/example/mock.js";
import { HttpExampleClient } from "./clients/example/http.js";
import type { ExampleClient } from "./clients/example/types.js";
import { loadSpec } from "./clients/openapi-spec.js";
import { Pending } from "./tools/pending-changes.js";
import type { FullAccess } from "./tools/types.js";
import { qdrantDocSearcher } from "./clients/docs/qdrant.js";
import { MockDocSearcher } from "./clients/docs/mock.js";
import type { DocSearcher } from "./clients/docs/types.js";

// stdout is the MCP protocol channel for stdio: all diagnostics go to stderr.
export const log = (msg: string) => process.stderr.write(`[mcp-example] ${msg}\n`);

/** Credentials for the upstream API, from API_AUTH. Add a case here for a new scheme. */
export function tokenProvider(cfg: ServerConfig): TokenProvider {
  switch (cfg.API_AUTH) {
    case "bearer": return new StaticTokenProvider(cfg.API_TOKEN!);
    case "basic": return new BasicAuthProvider(cfg.API_USERNAME!, cfg.API_PASSWORD!);
    case "api_key": return new ApiKeyProvider(cfg.API_KEY_HEADER, cfg.API_KEY!);
    case "oauth":
      return new ClientCredentialsProvider({ tokenUrl: cfg.OAUTH_TOKEN_URL!, clientId: cfg.OAUTH_CLIENT_ID!, clientSecret: cfg.OAUTH_CLIENT_SECRET!, scope: cfg.OAUTH_SCOPE, timeoutMs: cfg.API_TIMEOUT_MS });
    case "none": return new NoAuthProvider();
  }
}

export function buildClient(cfg: ServerConfig): ExampleClient {
  if (cfg.API_CLIENT === "mock") return new MockExampleClient();
  return new HttpExampleClient(
    new HttpClient({ baseUrl: cfg.API_BASE_URL, tokenProvider: tokenProvider(cfg), timeoutMs: cfg.API_TIMEOUT_MS, upstreamName: cfg.API_NAME }),
  );
}

// Shared by all requests: the HTTP entrypoint builds a new server for each one.
const pending = new Pending();
let full: FullAccess | undefined;

function fullAccess(cfg: ServerConfig): FullAccess | undefined {
  if (cfg.API_FULL_ACCESS !== "on") return undefined;
  if (!full) {
    const spec = loadSpec(fromRoot(cfg.API_SPEC_PATH!), new Set(cfg.API_CONFIRM_GETS));
    if (!spec) throw new Error("API_FULL_ACCESS=on but the OpenAPI spec at API_SPEC_PATH could not be read");
    // A typo here would silently drop the Confirm step for a GET that changes state.
    const gets = new Set(spec.requests.filter((r) => r.method === "GET").map((r) => r.path));
    const unknown = cfg.API_CONFIRM_GETS.filter((p) => !gets.has(p));
    if (unknown.length) throw new Error(`API_CONFIRM_GETS names GET paths that are not in the spec: ${unknown.join(", ")}`);
    full = { spec };
  }
  return full;
}

// One searcher per process: it holds the Qdrant connection and Foundry clients.
let docs: DocSearcher | undefined | null = null;
function docSearcher(cfg: ServerConfig): DocSearcher | undefined {
  if (docs === null) docs = cfg.API_CLIENT === "mock" && !cfg.QDRANT_URL ? new MockDocSearcher() : qdrantDocSearcher(cfg);
  return docs;
}

export function buildServer(cfg: ServerConfig, client: ExampleClient): McpServer {
  return createServer({
    client,
    apiName: cfg.API_NAME,
    audit: cfg.AUDIT_LOG === "on" ? new StderrAuditSink() : new NullAuditSink(),
    writes: cfg.API_WRITES === "on" && cfg.WRITE_KEY ? { pending, key: cfg.WRITE_KEY } : undefined,
    full: fullAccess(cfg),
    docs: docSearcher(cfg),
  });
}
