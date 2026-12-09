/** Shared between the server (route handlers) and the browser (chat UI). */

import type { AttachmentInfo } from "./attachment-types";
import type { TraceSpan } from "./trace/types";

export interface ToolEvent {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: "running" | "done" | "error";
  /** structuredContent returned by the MCP tool (already sanitised by the MCP server). */
  data?: unknown;
  /** Safe, user-facing error message. */
  error?: string;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools: ToolEvent[];
  /** Files the person attached to this message. */
  attachments?: AttachmentInfo[];
  error?: string;
  createdAt: string;
  /** How this answer was made (assistant messages). */
  trace?: TraceSpan[];
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

/** One NDJSON line streamed from POST /api/chat. */
export type StreamEvent =
  | { type: "conversation"; id: string; title: string }
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; id: string; ok: boolean; data?: unknown; error?: string }
  | { type: "error"; message: string }
  | { type: "span"; span: TraceSpan }
  | { type: "done" };
