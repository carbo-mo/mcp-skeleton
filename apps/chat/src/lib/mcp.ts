import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type OpenAI from "openai";
import { apiTraceFrom, type ToolTraceInfo } from "./trace/tool-trace";

export type FunctionTool = OpenAI.Responses.FunctionTool;

export interface ToolCallOutcome {
  ok: boolean;
  /** structuredContent for the UI cards. */
  data?: unknown;
  /** What the model sees. */
  text: string;
  /** Safe message for the user when ok is false. */
  error?: string;
  /** How the call ran (endpoints, search details), for the trace only. Never sent to the model. */
  trace?: ToolTraceInfo;
}

/** The tools the agent may call. Implemented over MCP in production, faked in tests. */
export interface ToolHost {
  tools: FunctionTool[];
  call(name: string, args: Record<string, unknown>): Promise<ToolCallOutcome>;
  close(): Promise<void>;
}

export class ToolServiceUnavailable extends Error {}

/** Tools only the interface may call, after a person confirmed: every `apply_*` tool. */
export const isInternalTool = (name: string) => name.startsWith("apply_");

export function forAssistant<T extends { name: string }>(tools: T[]): T[] {
  return tools.filter((t) => !isInternalTool(t.name));
}

export interface McpHost extends ToolHost {
  /** Names of the apply_* tools the server lists. */
  internalTools: string[];
  /** For the interface, never for the assistant. */
  callInternal(name: string, args: Record<string, unknown>): Promise<ToolCallOutcome>;
}

export async function connectMcp(url: string): Promise<McpHost> {
  const client = new Client({ name: "mcp-chat", version: "0.1.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    const { tools } = await client.listTools();
    return {
      tools: forAssistant(tools).map(toOpenAiTool),
      internalTools: tools.map((t) => t.name).filter(isInternalTool),
      call: async (name, args) => {
        if (isInternalTool(name)) return { ok: false, text: "Not allowed.", error: "The assistant may not do that." };
        return fromMcpResult(await client.callTool({ name, arguments: args }));
      },
      callInternal: async (name, args) => fromMcpResult(await client.callTool({ name, arguments: args })),
      close: () => client.close(),
    };
  } catch (err) {
    await client.close().catch(() => {});
    throw new ToolServiceUnavailable(err instanceof Error ? err.message : String(err));
  }
}

export function toOpenAiTool(tool: { name: string; description?: string; inputSchema: unknown }): FunctionTool {
  const { $schema: _ignored, ...parameters } = (tool.inputSchema ?? { type: "object" }) as Record<string, unknown>;
  return { type: "function", name: tool.name, description: tool.description ?? "", parameters, strict: false };
}

export function fromMcpResult(result: unknown): ToolCallOutcome {
  const r = result as { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean; _meta?: unknown };
  const trace = apiTraceFrom(r._meta);
  const text = (r.content ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
  if (r.isError) {
    return { ok: false, text: text || "Tool failed", error: errorMessageFrom(text).slice(0, 300), ...(trace ? { trace } : {}) };
  }
  return { ok: true, data: r.structuredContent, text: r.structuredContent ? JSON.stringify(r.structuredContent) : text, ...(trace ? { trace } : {}) };
}

/** Tool errors arrive as `{"error":{"kind","message"}}` JSON (runTool) or plain text (SDK validation). */
function errorMessageFrom(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === "string" && parsed.error.message) return parsed.error.message;
  } catch {
    // not JSON
  }
  return text || "The lookup failed.";
}
