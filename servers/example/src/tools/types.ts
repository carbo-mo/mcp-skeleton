import type { AuditSink } from "@mcp-skeleton/core";
import type { ApiSpec } from "../clients/openapi-spec.js";
import type { Pending } from "./pending-changes.js";
import type { ExampleClient } from "../clients/example/types.js";
import type { DocSearcher } from "../clients/docs/types.js";

/** Name in audit lines and in the MCP handshake. Rename it with your server. */
export const SERVER_NAME = "example";

export interface WriteDeps {
  /** Prepared changes, shared by every request in this process. */
  pending: Pending;
  /** Shared with the interface only; assistants never see it. */
  key: string;
}

/** Every request in the OpenAPI spec. Needs writes to be on too. */
export interface FullAccess {
  spec: ApiSpec;
}

/** Everything a tool may use. Add your own dependencies here (a second client, a clock, defaults, …). */
export interface ToolDeps {
  client: ExampleClient;
  audit: AuditSink;
  /** Upstream name for messages, e.g. "Billing API". */
  apiName: string;
  /** Present only when writes are switched on. */
  writes?: WriteDeps;
  full?: FullAccess;
  /** Document search; search_docs is only registered when present. */
  docs?: DocSearcher;
}

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** prepare_* tools save nothing, but each call creates a new pending change. */
export const PREPARE = { ...READ_ONLY, idempotentHint: false } as const;
/** apply_* tools: only the interface calls them, after a person confirmed. */
export const APPLY = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;
