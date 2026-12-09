import { z } from "zod";
import { clean, ms, safeEndpoint } from "./allow";
import type { RagHit } from "./types";

/** What a tool call reports about how it ran, next to its result. Server only; turned into spans by the Tracer. */
export type ToolTraceInfo = ApiTraceInfo | SearchTraceInfo;

export interface ApiEndpoint {
  endpoint: string;
  startMs: number;
  durationMs: number;
  status: number | null;
  attempts: number;
  outcome: "ok" | "error";
  items?: number;
}
export interface ApiTraceInfo { kind: "api"; endpoints: ApiEndpoint[]; dropped: number }

export interface SearchTraceInfo {
  kind: "search";
  backend: "qdrant" | "sqlite";
  query: string;
  source: string;
  mode: string;
  hits: RagHit[];
  /** Qdrant only. */
  diagnostics?: {
    collections: string[];
    retrievers: string[];
    prefetch: Record<string, number>;
    fusion: string;
    candidates: number;
    limit: number;
    filters: { kinds: string[]; conversationFiles: boolean };
    found: { docs: number; files: number };
    embedder: { model: string; dimensions: number | null; ok: boolean };
    reranker: { model: string; ran: boolean; failed: boolean; topN: number; floor: number; dropped: number } | null;
    timings: { syncMs?: number; embedMs: number; searchMs: number; rerankMs: number | null; totalMs: number };
  };
  /** SQLite: only the total is measured. */
  totalMs?: number;
}

const endpointSchema = z.object({
  endpoint: z.string(),
  startMs: z.number(),
  durationMs: z.number(),
  status: z.number().int().nullable(),
  attempts: z.number().int().min(0).max(20),
  outcome: z.enum(["ok", "error"]),
  items: z.number().int().min(0).optional(),
});
const metaSchema = z.object({ endpoints: z.array(z.unknown()).max(200), dropped: z.number().int().min(0).default(0) });

/** The MCP server's `_meta["mcp/trace"]`, checked again here: templates only, sane numbers, malformed entries dropped. */
export function apiTraceFrom(meta: unknown): ApiTraceInfo | undefined {
  const m = metaSchema.safeParse((meta as Record<string, unknown> | undefined)?.["mcp/trace"]);
  if (!m.success) return undefined;
  const endpoints = m.data.endpoints.flatMap((raw) => {
    const e = endpointSchema.safeParse(raw);
    if (!e.success) return [];
    return [{
      endpoint: safeEndpoint(e.data.endpoint),
      startMs: ms(e.data.startMs) ?? 0,
      durationMs: ms(e.data.durationMs) ?? 0,
      status: e.data.status !== null && e.data.status >= 100 && e.data.status < 600 ? e.data.status : null,
      attempts: e.data.attempts,
      outcome: e.data.outcome,
      ...(e.data.items === undefined ? {} : { items: e.data.items }),
    }];
  });
  return { kind: "api", endpoints, dropped: m.data.dropped + (m.data.endpoints.length - endpoints.length) };
}

/** A search query as it may appear in a span: one line, capped. */
export const safeQuery = (q: string) => clean(q, 300);
