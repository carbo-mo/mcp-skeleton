import type { Stamped } from "./types";

/** One line for the event viewer. Names and counts only: never arguments, results, titles or search text. */
export function describeEvent(e: Stamped): string {
  switch (e.type) {
    case "user.typing": return e.active ? "started" : "stopped";
    case "llm.token": return `${e.chars} characters`;
    case "llm.request.end": return e.outcome;
    case "rag.chunks": return `${e.chunks.length} passages`;
    case "rag.chunks.used": return `${e.chunkIds.length} passages`;
    case "plan.created": return `${e.steps.length} steps`;
    case "plan.step.update": return e.status;
    case "mcp.call.start":
    case "mcp.call.success":
    case "mcp.call.error": return e.tool;
    case "confirm.done": return e.outcome;
    case "chart.shown": return `${e.spec.points?.length ?? 0} values`;
    case "trace.span": return `${e.span.kind} · ${e.span.status}${e.span.endMs !== undefined ? ` · ${e.span.endMs - e.span.startMs} ms` : ""}`;
    case "trace.restore": return `${e.traces.length} answers`;
    default: return "";
  }
}
