import type { PlanStep, StepStatus } from "../lib/plan";
import type { ChartSpec } from "../lib/charts";
import type { TraceSpan } from "../lib/trace/types";

/** Facts about what the app is really doing. The 3D layer only listens to these. */
export type AppEvent =
  | { type: "user.typing"; active: boolean }
  | { type: "llm.request.start"; requestId: string }
  | { type: "llm.token"; requestId: string; chars: number }
  | { type: "llm.request.end"; requestId: string; outcome: "done" | "error" | "stopped" }
  | { type: "rag.query.start"; requestId: string; callId: string }
  | { type: "rag.chunks"; requestId: string; callId: string; chunks: { id: string; title: string }[] }
  | { type: "rag.chunks.used"; requestId: string; chunkIds: string[] }
  | { type: "plan.created"; steps: PlanStep[] }
  | { type: "plan.step.update"; stepId: string; status: StepStatus }
  | { type: "chat.reset" }
  | { type: "mcp.call.start"; callId: string; tool: string; args?: Record<string, unknown> }
  | { type: "mcp.call.success"; callId: string; tool: string; result: unknown }
  | { type: "mcp.call.error"; callId: string; tool: string }
  | { type: "chart.shown"; callId: string; spec: ChartSpec }
  | { type: "confirm.needed"; callId: string }
  | { type: "confirm.done"; outcome: "saved" | "problem" | "cancelled" }
  | { type: "trace.span"; span: TraceSpan }
  /** The saved traces of a conversation that was opened, one list per answer. */
  | { type: "trace.restore"; traces: unknown[][] };

export type AppEventType = AppEvent["type"];
/** `simulated` is true in the demo, so nothing can pass it off as real work. */
export type Stamped = AppEvent & { at: number; simulated: boolean };
