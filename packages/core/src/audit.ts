import { createHash, randomUUID } from "node:crypto";

export interface AuditEvent {
  ts: string;
  correlation_id: string;
  server: string;
  tool: string;
  /** SHA-256 of the canonical JSON args — lets calls be traced without logging values. */
  args_hash: string;
  outcome: "ok" | "error";
  error_kind?: string;
  upstream_status?: number;
  duration_ms: number;
}

export interface AuditSink {
  write(event: AuditEvent): void;
}

/** Writes one JSON line per event to stderr (stdout is reserved for the MCP stdio protocol). */
export class StderrAuditSink implements AuditSink {
  write(event: AuditEvent): void {
    process.stderr.write(JSON.stringify({ type: "audit", ...event }) + "\n");
  }
}

export class NullAuditSink implements AuditSink {
  write(): void {}
}

/** Collects events in memory — for tests. */
export class MemoryAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];
  write(event: AuditEvent): void {
    this.events.push(event);
  }
}

export function hashArgs(args: unknown): string {
  return createHash("sha256").update(canonicalJson(args)).digest("hex").slice(0, 16);
}

export function newCorrelationId(): string {
  return randomUUID();
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}
