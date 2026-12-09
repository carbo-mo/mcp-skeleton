import { needsPerson } from "../lib/prepared";
import type { ChartSpec } from "../lib/charts";
import { SHOW_CHART } from "../lib/chart-names";
import { REPLY_TOOLS } from "../lib/replies";
import { OPEN_SOURCE, citedIds, sourcesIn, sourcesOf } from "../lib/citations";
import { planProgress, SHOW_PLAN, type PlanTool } from "../lib/plan";
import type { StreamEvent } from "../lib/types";
import type { AppEvent } from "./types";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Turns the chat stream into events, remembering which call belongs to which tool. One per request. */
export class StreamTranslator {
  private readonly calls = new Map<string, string>();
  private ended = false;
  private tools: PlanTool[] = [];
  private text = "";
  private used = 0;
  private steps = new Map<string, string>();
  constructor(private readonly requestId: string) {}

  translate(ev: StreamEvent): AppEvent[] {
    const requestId = this.requestId;
    switch (ev.type) {
      case "text":
        if (!ev.delta) return [];
        this.text += ev.delta;
        return [{ type: "llm.token", requestId, chars: ev.delta.length }, ...this.citations()];
      case "tool_start":
        this.calls.set(ev.id, ev.name);
        this.tools.push({ id: ev.id, name: ev.name, status: "running" });
        if (ev.name === SHOW_PLAN || ev.name === OPEN_SOURCE || REPLY_TOOLS.has(ev.name)) return [];
        if (ev.name === SHOW_CHART) return this.progress();
        return [
          ev.name === "search_docs" ? { type: "rag.query.start", requestId, callId: ev.id } : { type: "mcp.call.start", callId: ev.id, tool: ev.name, args: ev.args },
          ...this.progress(),
        ];
      case "tool_result": {
        const tool = this.calls.get(ev.id) ?? "unknown";
        this.tools = this.tools.map((x) => (x.id === ev.id ? { ...x, status: ev.ok ? "done" : "error", data: ev.data } : x));
        return [...this.result(ev, tool), ...this.progress()];
      }
      case "done":
        return this.end("done");
      case "error":
        return this.end(ev.message === "Stopped." ? "stopped" : "error");
      case "span":
        return ev.span && typeof ev.span === "object" ? [{ type: "trace.span", span: ev.span }] : [];
      case "conversation":
        return [];
      default:
        // Newer servers may send events this page does not know yet.
        return [];
    }
  }

  /** Reported once, whichever way the request finished. */
  end(outcome: "done" | "error" | "stopped"): AppEvent[] {
    if (this.ended) return [];
    this.ended = true;
    this.tools = this.tools.map((x) => (x.status === "running" ? { ...x, status: "error" } : x));
    return [...this.progress(), { type: "llm.request.end", requestId: this.requestId, outcome }];
  }

  private result(ev: Extract<StreamEvent, { type: "tool_result" }>, tool: string): AppEvent[] {
    // A plan, chart or source that could not be drawn is not a failed lookup.
    if (tool === SHOW_PLAN || tool === OPEN_SOURCE || REPLY_TOOLS.has(tool)) return [];
    if (tool === SHOW_CHART) return ev.ok && isObj(ev.data) ? [{ type: "chart.shown", callId: ev.id, spec: ev.data as unknown as ChartSpec }] : [];
    if (!ev.ok) return [{ type: "mcp.call.error", callId: ev.id, tool }];
    if (tool === "search_docs")
      return [{ type: "rag.chunks", requestId: this.requestId, callId: ev.id, chunks: sourcesOf(ev.data).map((s) => ({ id: s.id, title: `${s.document}: ${s.section}` })) }];
    const done: AppEvent[] = [{ type: "mcp.call.success", callId: ev.id, tool, result: ev.data }];
    // A prepared change waits for a person.
    return needsPerson(tool) ? [...done, { type: "confirm.needed", callId: ev.id }] : done;
  }

  private citations(): AppEvent[] {
    const ids = citedIds(this.text, sourcesIn(this.tools));
    if (ids.length === this.used) return [];
    this.used = ids.length;
    return [{ type: "rag.chunks.used", requestId: this.requestId, chunkIds: ids }];
  }

  /** A new plan, and every step that moved since last time. */
  private progress(): AppEvent[] {
    const now = planProgress(this.tools, this.ended);
    const out: AppEvent[] = [];
    if (now.length && !this.steps.has(now[0]!.id)) {
      out.push({ type: "plan.created", steps: now.map(({ id, label, tool }) => ({ id, label, tool })) });
      this.steps = new Map(now.map((s) => [s.id, "pending"]));
    }
    for (const s of now) {
      if (this.steps.get(s.id) === s.status) continue;
      this.steps.set(s.id, s.status);
      out.push({ type: "plan.step.update", stepId: s.id, status: s.status });
    }
    return out;
  }
}
