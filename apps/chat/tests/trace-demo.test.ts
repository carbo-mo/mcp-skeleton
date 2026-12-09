import { describe, expect, it } from "vitest";
import { DEMOS } from "../src/events/simulator";
import { traceScript } from "../src/events/trace-demo";
import { StreamTranslator } from "../src/events/from-stream";
import type { TraceSpan } from "../src/lib/trace/types";
import { Tracer } from "../src/lib/trace/tracer";
import { NO_TRACE, addSpan, partialWhy, summaryOf } from "../src/trace/model";

function spansOf(steps = traceScript()) {
  let state = NO_TRACE;
  for (const s of steps) if (s.event.type === "span") state = addSpan(state, s.event.span);
  return state.turns[0]!.spans;
}

describe("?demo=trace", () => {
  it("is a new answer on every run", () => {
    const a = spansOf(DEMOS.trace.script);
    const b = spansOf(DEMOS.trace.script);
    expect(a[0]!.turnId).not.toBe(b[0]!.turnId);
  });

  it("shows every part of the world, all marked as not measured", () => {
    const spans = spansOf();
    const kinds = new Set(spans.map((s) => s.kind));
    for (const k of ["question", "llm", "plan", "rag.tool", "rag.embed", "rag.search", "rag.rerank", "rag.select", "mcp.tool", "api.endpoint", "chart", "answer"]) expect(kinds).toContain(k);
    expect(spans.every((s) => s.measured === false)).toBe(true);
    expect(spans.every((s) => s.status !== "running")).toBe(true);
    // One lookup failed and was asked again; one request needed a retry.
    const lookups = spans.filter((s) => s.kind === "mcp.tool" && s.label === spans.find((x) => x.callId === "c1")!.label);
    expect(lookups.map((s) => s.status)).toEqual(["error", "ok"]);
    expect(spans.some((s) => s.kind === "api.endpoint" && s.details?.retries === 1)).toBe(true);
    expect(spans.find((s) => s.kind === "rag.select")!.used).toEqual(["S1"]);
    expect(partialWhy(spans, true)).toBe("");
    expect(summaryOf(spans)).toMatch(/^Searched the documents, made 3 Example API lookups \(4 requests\), used 1 passage · 1\d\.\d s$/);
  });

  it("goes through the same translator as a real answer, with simulated text", () => {
    const steps = traceScript();
    const tr = new StreamTranslator("demo");
    const events = steps.flatMap((s) => tr.translate(s.event));
    expect(events.filter((e) => e.type === "trace.span").length).toBe(steps.filter((s) => s.event.type === "span").length);
    const text = steps.flatMap((s) => (s.event.type === "text" ? [s.event.delta] : [])).join("");
    expect(text).toMatch(/simulation with made-up data/);
  });
});

describe("partial traces", () => {
  const span = (id: string, kind: TraceSpan["kind"], status: TraceSpan["status"]): TraceSpan => ({ id, turnId: "t", kind, label: id, startMs: 0, status });
  it("says why a trace is incomplete", () => {
    expect(partialWhy([span("a", "answer", "cancelled")], true)).toMatch(/stopped/);
    expect(partialWhy([span("a", "answer", "error")], true)).toMatch(/failed/);
    expect(partialWhy([span("m", "mcp.tool", "running"), span("a", "answer", "ok")], true)).toMatch(/connection ended/);
    expect(partialWhy([span("m", "mcp.tool", "running")], false)).toBe("");
    expect(partialWhy([span("q", "question", "ok")], true)).toMatch(/before the answer/);
  });

  it("records a failed document search (Qdrant down) as a red Library step with no stages", () => {
    const t = new Tracer("t", () => {}, () => 0);
    const s = t.tool("x", "search_docs", { query: "q" });
    t.toolDone(s, "search_docs", { ok: false, error: "Document search is not available right now." });
    expect(t.spans()).toEqual([expect.objectContaining({ kind: "rag.tool", status: "error", error: { plain: "Document search is not available right now." } })]);
  });
});
