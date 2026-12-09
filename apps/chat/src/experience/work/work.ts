import { needsPerson } from "../../lib/prepared";
import type { Stamped } from "../../events/types";
import type { PlanStep, StepStatus } from "../../lib/plan";

export interface Call { id: string; tool: string; kind: "api" | "docs"; status: "running" | "done" | "error"; request?: unknown; result?: unknown }
export interface Passage { id: string; title: string; used: boolean }
/** What the current or latest answer did. Built only from events. */
export interface Work {
  requestId: string | null;
  simulated: boolean;
  running: boolean;
  steps: (PlanStep & { status: StepStatus })[];
  calls: Call[];
  passages: Passage[];
}
export const NO_WORK: Work = { requestId: null, simulated: false, running: false, steps: [], calls: [], passages: [] };

export function reduceWork(w: Work, e: Stamped): Work {
  const setCall = (id: string, patch: Partial<Call>) => ({ ...w, calls: w.calls.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  switch (e.type) {
    case "chat.reset":
      return NO_WORK;
    case "llm.request.start":
      return { ...NO_WORK, requestId: e.requestId, simulated: e.simulated, running: true };
    case "llm.request.end":
      if (e.requestId !== w.requestId) return w;
      return { ...w, running: false, calls: w.calls.map((c) => (c.status === "running" ? { ...c, status: "error" } : c)) };
    case "plan.created":
      return { ...w, steps: e.steps.map((s) => ({ ...s, status: "pending" })) };
    case "plan.step.update":
      return { ...w, steps: w.steps.map((s) => (s.id === e.stepId ? { ...s, status: e.status } : s)) };
    case "rag.query.start":
      return { ...w, calls: [...w.calls, { id: e.callId, tool: "search_docs", kind: "docs", status: "running" }] };
    case "rag.chunks": {
      const known = new Set(w.passages.map((p) => p.id));
      return { ...setCall(e.callId, { status: "done" }), passages: [...w.passages, ...e.chunks.filter((c) => !known.has(c.id)).map((c) => ({ ...c, used: false }))] };
    }
    case "rag.chunks.used":
      return e.requestId === w.requestId ? { ...w, passages: w.passages.map((p) => (e.chunkIds.includes(p.id) ? { ...p, used: true } : p)) } : w;
    case "mcp.call.start":
      return { ...w, calls: [...w.calls, { id: e.callId, tool: e.tool, kind: "api", status: "running", request: e.args }] };
    case "mcp.call.success":
      // A prepared change carries the code that confirms it, so it is never kept here.
      return setCall(e.callId, { status: "done", result: needsPerson(e.tool) ? undefined : e.result });
    case "mcp.call.error":
      return setCall(e.callId, { status: "error" });
    default:
      return w;
  }
}

export interface Flow { ai: boolean; docs: boolean; api: boolean }
/** Which connections carry something right now. */
export function flowOf(w: Work): Flow {
  const busy = (kind: Call["kind"]) => w.calls.some((c) => c.kind === kind && c.status === "running");
  return { ai: w.running && !busy("docs") && !busy("api"), docs: busy("docs"), api: busy("api") };
}
