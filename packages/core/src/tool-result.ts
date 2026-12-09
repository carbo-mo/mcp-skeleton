import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ToolError, isToolError } from "./errors.js";
import { type AuditSink, hashArgs, newCorrelationId } from "./audit.js";
import { collectTrace, type ToolTrace } from "./trace.js";

/** Where a tool result carries its trace. In `_meta`, never in structuredContent, so it never reaches a model. */
export const TRACE_META_KEY = "mcp/trace";

/** Successful result: structured content for clients + JSON text for older clients. */
export function okResult<T extends Record<string, unknown>>(data: T): CallToolResult {
  return {
    structuredContent: data,
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

/** Error result with a stable, machine-readable kind and a safe message. */
export function errorResult(err: ToolError, correlationId?: string): CallToolResult {
  const payload = {
    error: {
      kind: err.kind,
      message: err.safeMessage,
      retryable: err.retryable,
      ...(correlationId ? { correlation_id: correlationId } : {}),
    },
  };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

export interface RunToolContext {
  server: string;
  tool: string;
  audit: AuditSink;
}

/**
 * Wrap a tool handler: times it, audits the outcome and converts every failure
 * into a safe MCP error result. Unknown errors are reported generically.
 */
export async function runTool<A>(
  ctx: RunToolContext,
  args: A,
  handler: (args: A) => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  const correlationId = newCorrelationId();
  const started = performance.now();
  const base = {
    ts: new Date().toISOString(),
    correlation_id: correlationId,
    server: ctx.server,
    tool: ctx.tool,
    args_hash: hashArgs(args),
  };
  const { result, trace } = await collectTrace(() => handler(args));
  const withTrace = (r: CallToolResult): CallToolResult => ({ ...r, _meta: { ...r._meta, [TRACE_META_KEY]: trace satisfies ToolTrace } });
  if (result.status === "fulfilled") {
    ctx.audit.write({ ...base, outcome: "ok", duration_ms: Math.round(performance.now() - started) });
    return withTrace(okResult(result.value));
  }
  const err = result.reason;
  const toolErr = isToolError(err)
    ? err
    : new ToolError("upstream_error", "An unexpected error occurred while handling this request.", { cause: err });
  ctx.audit.write({
    ...base,
    outcome: "error",
    error_kind: toolErr.kind,
    upstream_status: toolErr.upstreamStatus,
    duration_ms: Math.round(performance.now() - started),
  });
  if (!isToolError(err)) {
    process.stderr.write(JSON.stringify({ type: "unexpected_error", correlation_id: correlationId, error: String(err) }) + "\n");
  }
  return withTrace(errorResult(toolErr, correlationId));
}
