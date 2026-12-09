import { describe, expect, it, vi } from "vitest";
import { runTurn, type LlmEvent, type LlmRequest, type LlmStream } from "../src/lib/agent";
import { fromMcpResult, toOpenAiTool, type ToolHost } from "../src/lib/mcp";
import { SEARCH_DOCS, withDocSearch, type DocSearchBackend } from "../src/lib/rag/tool";
import { HIDDEN, safeArgs, safeEndpoint } from "../src/lib/trace/allow";
import { apiTraceFrom } from "../src/lib/trace/tool-trace";
import { Tracer } from "../src/lib/trace/tracer";
import type { TraceSpan } from "../src/lib/trace/types";
import type { StreamEvent, UiMessage } from "../src/lib/types";
import { StreamTranslator } from "../src/events/from-stream";
import type { Stamped } from "../src/events/types";
import { NO_TRACE, activeAt, addSpan, restore, stationOf, summaryOf, traceAt } from "../src/trace/model";
import { reduceTrace } from "../src/trace/use-trace";

function scriptedLlm(rounds: LlmEvent[][]): LlmStream {
  let n = 0;
  return async function* (_req: LlmRequest) {
    const round = rounds[n++];
    if (!round) throw new Error("no more scripted rounds");
    yield* round;
  };
}
const text = (delta: string): LlmEvent => ({ type: "text", delta });
const call = (id: string, name: string, args: unknown): LlmEvent => ({ type: "tool_call", id, name, args: JSON.stringify(args) });

const META = {
  "mcp/trace": {
    endpoints: [
      { endpoint: "GET /users/{id}", startMs: 2, durationMs: 40, status: 200, attempts: 1, outcome: "ok", items: 1 },
      { endpoint: "GET /posts", startMs: 45, durationMs: 90, status: 200, attempts: 2, outcome: "ok", items: 12 },
      { endpoint: "GET /posts/2026-104512", startMs: 140, durationMs: 30, status: 404, attempts: 1, outcome: "error" },
      { endpoint: 42, startMs: "x" },
    ],
    dropped: 0,
  },
};

describe("trace allow-list", () => {
  it("never lets bodies, API parameter values, change ids, write keys or unknown fields through", () => {
    const out = safeArgs({
      user_id: 7,
      post_id: 2026104512,
      company_code: "ACME01",
      body_json: '{"taxNumber":"9001234567","address":"1 Main Rd"}',
      params: [{ name: "tin", value: "9001234567" }],
      change_id: "chg_1",
      write_key: "k".repeat(40),
      consignee_address: "1 Main Rd",
      scopes: [{ entity_code: "ACME_ZA", country_code: "ZA", tin: "9001234567" }],
    });
    expect(out).toMatchObject({ user_id: 7, post_id: 2026104512 });
    for (const k of ["company_code", "body_json", "params", "change_id", "write_key", "consignee_address", "scopes"]) expect(out[k]).toBe(HIDDEN);
    expect(JSON.stringify(out)).not.toMatch(/ACME01|9001234567|Main Rd|kkkk/);
  });

  it("accepts endpoint templates and refuses filled paths", () => {
    expect(safeEndpoint("GET /users/{user_id}/posts")).toBe("GET /users/{user_id}/posts");
    expect(safeEndpoint("PATCH /posts/{id}")).toBe("PATCH /posts/{id}");
    expect(safeEndpoint("GET /api/work-items")).toBe("GET /api/work-items");
    for (const filled of ["GET /posts/2026-104512", "GET /users/7", "GET /users/ACME01", "GET /people/a@b.c", "GET /x?y=1", "rm -rf /", "<b>GET /a</b>"]) {
      expect(safeEndpoint(filled)).toBe("endpoint not named");
    }
  });

  it("reads the API trace from _meta, drops malformed entries, and keeps it away from the model", () => {
    const t = apiTraceFrom(META)!;
    expect(t.endpoints).toHaveLength(3);
    expect(t.dropped).toBe(1);
    expect(t.endpoints[2]).toMatchObject({ endpoint: "endpoint not named", status: 404, outcome: "error" });
    const r = fromMcpResult({ structuredContent: { a: 1 }, content: [{ type: "text", text: '{"a":1}' }], _meta: META });
    expect(r.trace?.kind).toBe("api");
    expect(r.text).not.toMatch(/mcp\/trace|users/);
    expect(apiTraceFrom({ "mcp/trace": "nonsense" })).toBeUndefined();
  });
});

describe("spans from a real turn", () => {
  async function turn(rounds: LlmEvent[][], host: ToolHost) {
    const events: StreamEvent[] = [];
    const assistant: UiMessage = { id: "turn-1", role: "assistant", text: "", tools: [], createdAt: "" };
    let clock = 0;
    const tracer = new Tracer("turn-1", (span) => events.push({ type: "span", span }), () => (clock += 5));
    tracer.question(4, 0);
    await runTurn({ history: [], userText: "q", assistant, llm: scriptedLlm(rounds), tools: host, emit: (e) => events.push(e), tracer });
    tracer.finish("ok");
    return { events, spans: tracer.spans(), assistant };
  }

  it("records the rounds, the MCP tool and each endpoint it used, in order", async () => {
    const host: ToolHost = {
      tools: [toOpenAiTool({ name: "get_user", inputSchema: { type: "object" } })],
      call: vi.fn(async () => fromMcpResult({ structuredContent: { ok: true }, content: [], _meta: META })),
      close: async () => {},
    };
    const { spans, events } = await turn([[call("c1", "get_user", { user_id: 7, company_code: "ACME01" })], [text("Done.")]], host);
    expect(spans.map((s) => s.kind)).toEqual(["question", "llm", "mcp.tool", "api.endpoint", "api.endpoint", "api.endpoint", "llm", "answer"]);
    const tool = spans.find((s) => s.kind === "mcp.tool")!;
    expect(tool).toMatchObject({ callId: "c1", status: "ok", details: { user_id: 7, company_code: HIDDEN } });
    const bays = spans.filter((s) => s.kind === "api.endpoint");
    expect(bays.every((b) => b.parentId === tool.id && b.callId === "c1")).toBe(true);
    expect(bays[1]).toMatchObject({ details: { request: 2, items: 12, retries: 1 }, technical: { status: 200, attempts: 2 } });
    expect(bays[2]).toMatchObject({ status: "error", technical: { endpoint: "endpoint not named" } });
    expect(bays[0]!.startMs).toBe(tool.startMs + 2);
    expect(spans.every((s) => s.status !== "running")).toBe(true);
    expect(JSON.stringify(spans)).not.toMatch(/ACME01|2026-104512/);
    expect(events.filter((e) => e.type === "span").length).toBeGreaterThan(spans.length); // starts and ends both streamed
  });

  it("records the search: query, timings of each stage, scores before and after rerank; used comes from citations", async () => {
    const backend: DocSearchBackend = {
      searchesFiles: true,
      search: async () => ({
        mode: "hybrid+rerank",
        unreadable: [],
        hits: [
          { document: "CPC.pdf", section: "Home use", pages: [1], kind: "guide", text: "11 00", score: 0.91, fusedRank: 3 },
          { document: "Guide.pdf", section: "Bond", pages: [4], kind: "guide", text: "bond", score: 0.42, fusedRank: 1 },
        ],
        diagnostics: {
          collections: ["docs__text-embedding-3-small"], retrievers: ["dense", "text", "codes"], prefetch: { dense: 40, text: 40, codes: 20 },
          fusion: "rrf", candidates: 30, limit: 6, filters: { kinds: ["guide"], conversationFiles: false }, found: { docs: 30, files: 0 },
          embedder: { model: "text-embedding-3-small", dimensions: 1536, ok: true },
          reranker: { model: "Cohere-rerank-v5-pro", ran: true, failed: false, topN: 12, floor: 0, dropped: 0 },
          timings: { embedMs: 80, searchMs: 30, rerankMs: 200, totalMs: 320 },
        },
      }),
    };
    const host = withDocSearch({ tools: [], call: async () => ({ ok: true, text: "" }), close: async () => {} }, backend, "conv");
    const { spans, assistant } = await turn([[call("s1", SEARCH_DOCS, { query: "CPC  home\u0007use", source: "guides" })], [text("Use 11 00 [S1].")]], host);
    const tracer = new Tracer("turn-1", () => {}, () => 0);
    const search = spans.find((s) => s.kind === "rag.tool")!;
    expect(search).toMatchObject({ label: "Searched the user guides", details: { query: "CPC home use", found: 2 }, technical: { fusion: "rrf", rerank_model: "Cohere-rerank-v5-pro" } });
    expect(search.hits).toEqual([
      expect.objectContaining({ id: "S1", score: 0.91, rankBefore: 3, rankAfter: 1 }),
      expect.objectContaining({ id: "S2", score: 0.42, rankBefore: 1, rankAfter: 2 }),
    ]);
    const stages = spans.filter((s) => s.parentId === search.id);
    expect(stages.map((s) => [s.kind, s.endMs! - s.startMs])).toEqual([["rag.embed", 80], ["rag.search", 30], ["rag.rerank", 200]]);
    expect(stages[1]!.startMs).toBe(stages[0]!.endMs);
    // "used" is decided from the [S#] marks in the answer, never guessed
    tracer.used(["S1", "S2"], ["S1"]);
    expect(tracer.spans()[0]).toMatchObject({ kind: "rag.select", used: ["S1"], details: { found: 2, used: 1 } });
    expect(assistant.text).toContain("[S1]");
    expect(JSON.stringify(search)).not.toMatch(/"text":"11 00"|vector/);
  });

  it("marks scores as not measured for the older SQLite search", async () => {
    const backend: DocSearchBackend = { searchesFiles: false, search: async () => ({ mode: "keywords", unreadable: [], hits: [{ document: "d", section: "s", text: "t" }] }) };
    const r = await withDocSearch({ tools: [], call: async () => ({ ok: true, text: "" }), close: async () => {} }, backend, "c").call(SEARCH_DOCS, { query: "q" });
    expect(r.trace).toMatchObject({ kind: "search", backend: "sqlite", hits: [{ id: "S1", score: null }] });
  });

  it("closes open steps when the answer is stopped, and buttons and citations get no span", async () => {
    const t = new Tracer("t", () => {}, () => 0);
    expect(t.tool("x", "suggest_next", {})).toBeUndefined();
    const open = t.tool("y", "get_declaration", {})!;
    t.finish("cancelled", "Stopped.");
    expect(t.spans().find((s) => s.id === open.id)!.status).toBe("cancelled");
    expect(t.spans().at(-1)).toMatchObject({ kind: "answer", status: "cancelled" });
  });
});

describe("trace model in the browser", () => {
  const span = (id: string, startMs: number, endMs: number | undefined, extra: Partial<TraceSpan> = {}): TraceSpan => ({
    id, turnId: "t1", kind: "llm", label: id, startMs, endMs, status: endMs === undefined ? "running" : "ok", ...extra,
  });
  const stamp = (e: object) => ({ ...e, at: 0, simulated: false }) as Stamped;

  it("merges spans by id whatever order they arrive in, and drops malformed ones quietly", () => {
    let s = NO_TRACE;
    s = addSpan(s, span("b", 50, 80));
    s = addSpan(s, span("a", 0, undefined));
    s = addSpan(s, span("a", 0, 40)); // the end of "a" arrives after "b"
    s = addSpan(s, span("a", 0, 40)); // twice
    s = addSpan(s, { id: "bad", turnId: "t1", kind: "nope", label: "x", startMs: 0, status: "ok" });
    s = addSpan(s, "<script>");
    expect(s.turns[0]!.spans.map((x) => [x.id, x.status])).toEqual([["a", "ok"], ["b", "ok"]]);
  });

  it("replay reaches exactly the live state at the end, and shows running steps on the way", () => {
    const spans = [span("q", 0, 0, { kind: "question" }), span("tool", 10, 100, { kind: "mcp.tool" }), span("bay", 20, 60, { kind: "api.endpoint", parentId: "tool" })];
    expect(traceAt(spans, Infinity)).toEqual(spans);
    const mid = traceAt(spans, 30);
    expect(mid.map((s) => [s.id, s.status])).toEqual([["q", "ok"], ["tool", "running"], ["bay", "running"]]);
    expect(activeAt(spans, 30)!.id).toBe("bay");
    expect(traceAt(spans, 5).map((s) => s.id)).toEqual(["q"]);
  });

  it("summarises an answer and maps each step to its station", () => {
    const spans = [
      span("s", 0, 400, { kind: "rag.tool" }),
      span("m", 400, 900, { kind: "mcp.tool" }),
      span("e1", 410, 500, { kind: "api.endpoint" }),
      span("e2", 410, 600, { kind: "api.endpoint" }),
      span("u", 4100, 4100, { kind: "rag.select", used: ["S1", "S2"] }),
    ];
    expect(summaryOf(spans)).toBe("Searched the documents, made 1 Example API lookup (2 requests), used 2 passages · 4.1 s");
    expect(["rag.rerank", "api.endpoint", "mcp.tool", "confirm"].map((k) => stationOf(k as TraceSpan["kind"]))).toEqual(["library", "warehouse", "dock", "desk"]);
  });

  it("restores saved traces as finished, and a cut stream leaves steps marked unfinished", () => {
    const r = restore([[span("a", 0, 10)], [span("b", 0, undefined, { turnId: "t2" })]]);
    expect(r.turns.map((t) => t.ended)).toEqual([true, true]);
    let s = reduceTrace(NO_TRACE, stamp({ type: "trace.span", span: span("x", 0, undefined) }));
    expect(s.turns[0]!.ended).toBe(false);
    s = reduceTrace(s, stamp({ type: "llm.request.end", requestId: "r", outcome: "error" }));
    expect(s.turns[0]!.ended).toBe(true);
    expect(reduceTrace(s, stamp({ type: "chat.reset" }))).toBe(NO_TRACE);
  });

  it("the stream translator passes spans on and ignores event types it does not know", () => {
    const tr = new StreamTranslator("r1");
    expect(tr.translate({ type: "span", span: span("a", 0, 1) })).toEqual([{ type: "trace.span", span: span("a", 0, 1) }]);
    expect(tr.translate({ type: "something_new" } as unknown as StreamEvent)).toEqual([]);
  });
});
