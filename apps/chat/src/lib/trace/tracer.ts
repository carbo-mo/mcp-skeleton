import { HIDDEN, clean, safeArgs } from "./allow";
import type { ApiTraceInfo, SearchTraceInfo, ToolTraceInfo } from "./tool-trace";
import { MAX_SPANS_PER_TURN, type Fact, type SpanKind, type SpanStatus, type TraceSpan } from "./types";
import { endpointWords, toolWords } from "./words";
import { APP } from "../../config/app";

/** Tools that only shape the reply (buttons, citations): no span of their own. */
const QUIET = new Set(["suggest_next", "ask_choice", "open_source"]);
const KIND_OF: Record<string, SpanKind> = { search_docs: "rag.tool", show_chart: "chart", show_plan: "plan", read_attachment: "file.read" };
const NEEDS_PERSON = /^prepare_/;

type NewSpan = Omit<TraceSpan, "id" | "turnId" | "startMs" | "status"> & { startMs?: number; status?: SpanStatus };

/**
 * Builds the trace of one answer on the server. Every span passes the allow-list before it is emitted.
 * Times are ms from the start of the answer, so the browser never compares clocks.
 */
export class Tracer {
  private readonly t0: number;
  private readonly list: TraceSpan[] = [];
  private n = 0;
  private dropped = 0;
  private answer?: TraceSpan;

  constructor(
    readonly turnId: string,
    private readonly emit: (span: TraceSpan) => void,
    private readonly clock: () => number = () => performance.now(),
  ) {
    this.t0 = clock();
  }

  now(): number {
    return Math.max(0, Math.round(this.clock() - this.t0));
  }

  start(s: NewSpan): TraceSpan {
    const span: TraceSpan = { ...s, id: `${s.kind}-${++this.n}`, turnId: this.turnId, startMs: s.startMs ?? this.now(), status: s.status ?? "running" };
    if (this.list.length >= MAX_SPANS_PER_TURN) {
      this.dropped++;
      return span;
    }
    this.list.push(span);
    this.emit({ ...span });
    return span;
  }

  update(span: TraceSpan, patch: Partial<TraceSpan>): void {
    Object.assign(span, patch);
    if (this.list.includes(span)) this.emit({ ...span });
  }

  end(span: TraceSpan, status: SpanStatus = "ok", patch: Partial<TraceSpan> = {}): void {
    this.update(span, { endMs: Math.max(span.startMs, patch.endMs ?? this.now()), ...patch, status });
  }

  /** A finished step that happened at a known time (children reported by a tool). */
  done(s: NewSpan & { startMs: number; endMs: number }, status: SpanStatus = "ok"): TraceSpan {
    return this.start({ ...s, status });
  }

  question(words: number, files: number): void {
    this.done({
      kind: "question",
      label: "Your question",
      plain: files ? `You asked a question and sent ${files} file${files === 1 ? "" : "s"}.` : "You asked a question.",
      details: { words, files },
      startMs: 0,
      endMs: 0,
    });
  }

  round(round: number): TraceSpan {
    return this.start({
      kind: "llm",
      label: round === 0 ? "Read your question" : "Read what came back",
      plain: round === 0 ? "The AI read your question and decided how to answer it." : "The AI read the results and decided what to do next.",
      technical: { round: round + 1 },
    });
  }

  roundDone(span: TraceSpan, tools: string[], usage?: { input: number; output: number }): void {
    const visible = tools.filter((t) => !QUIET.has(t));
    this.end(span, "ok", {
      details: { decided: visible.length ? visible.map(toolWords).join("; ") : "Write the answer" },
      technical: { ...span.technical, tools: tools.map((t) => clean(t, 60)), ...(usage ? { input_tokens: usage.input, output_tokens: usage.output } : { tokens: "not measured" }) },
    });
  }

  /** The answer's text started arriving. */
  writing(): void {
    this.answer ??= this.start({ kind: "answer", label: "Wrote the answer", plain: "The AI wrote the answer you see." });
  }

  /** A tool call started. Returns undefined for tools that only shape the reply. */
  tool(callId: string, name: string, args: Record<string, unknown>): TraceSpan | undefined {
    if (QUIET.has(name)) return undefined;
    const kind = KIND_OF[name] ?? "mcp.tool";
    return this.start({
      kind,
      callId,
      label: toolWords(name),
      plain: kind === "mcp.tool" ? `${toolWords(name)} in ${APP.apiName}, through the MCP server.` : `${toolWords(name)}.`,
      details: safeArgs(args),
      technical: { tool: clean(name, 60) },
    });
  }

  toolDone(span: TraceSpan | undefined, name: string, outcome: { ok: boolean; error?: string; trace?: ToolTraceInfo }): void {
    if (!span) return;
    const error = outcome.ok ? undefined : { plain: clean(outcome.error ?? "It didn't work.", 300) };
    if (outcome.trace?.kind === "api") this.endpoints(span, outcome.trace);
    if (outcome.trace?.kind === "search") this.search(span, outcome.trace);
    this.end(span, outcome.ok ? "ok" : "error", error ? { error } : {});
    if (outcome.ok && NEEDS_PERSON.test(name)) {
      const at = this.now();
      this.done({
        kind: "confirm",
        parentId: span.id,
        callId: span.callId,
        label: "Waiting for Confirm",
        plain: "Nothing is saved until a signed-in person presses Confirm.",
        startMs: at,
        endMs: at,
      });
    }
  }

  private endpoints(parent: TraceSpan, t: ApiTraceInfo): void {
    t.endpoints.forEach((e, i) => {
      const startMs = parent.startMs + e.startMs;
      const practice = e.status === null && e.attempts === 0;
      this.done(
        {
          kind: "api.endpoint",
          parentId: parent.id,
          callId: parent.callId,
          label: `Read ${endpointWords(e.endpoint)}`,
          plain: practice
            ? `Read ${endpointWords(e.endpoint)} from practice data (no request was sent to ${APP.apiName}).`
            : `Asked ${APP.apiName} for ${endpointWords(e.endpoint)}${e.attempts > 1 ? `, after ${e.attempts - 1} retr${e.attempts === 2 ? "y" : "ies"}` : ""}.`,
          details: { request: i + 1, ...(e.items === undefined ? {} : { items: e.items }), ...(e.attempts > 1 ? { retries: e.attempts - 1 } : {}) },
          technical: { endpoint: e.endpoint, status: e.status ?? "no HTTP request", attempts: e.attempts, duration_ms: e.durationMs },
          measured: !practice,
          startMs,
          endMs: startMs + e.durationMs,
          ...(e.outcome === "error" ? { error: { plain: `${APP.apiName} answered ${e.status ?? "nothing"}.`, code: e.status === null ? undefined : String(e.status) } } : {}),
        },
        e.outcome === "ok" ? "ok" : "error",
      );
    });
    this.update(parent, {
      technical: { ...parent.technical, endpoints: t.endpoints.length, ...(t.dropped ? { endpoints_not_shown: t.dropped } : {}) },
    });
  }

  private search(parent: TraceSpan, t: SearchTraceInfo): void {
    const d = t.diagnostics;
    const facts: Record<string, Fact | string[]> = { backend: t.backend, mode: t.mode, source: t.source, passages: t.hits.length };
    if (d) {
      Object.assign(facts, {
        collections: d.collections,
        retrievers: d.retrievers,
        fusion: d.fusion,
        candidates: d.candidates,
        top_k: d.limit,
        kinds: d.filters.kinds.length ? d.filters.kinds : "all",
        conversation_files: d.filters.conversationFiles,
        found_docs: d.found.docs,
        found_files: d.found.files,
        embed_model: d.embedder.model,
        embed_dimensions: d.embedder.dimensions,
        rerank_model: d.reranker?.model ?? "none",
        rerank_dropped: d.reranker?.dropped ?? 0,
        total_ms: d.timings.totalMs,
      });
      let at = parent.startMs + (d.timings.syncMs ?? 0);
      const child = (kind: SpanKind, label: string, plain: string, dur: number, technical: Record<string, Fact | string[]>, status: SpanStatus = "ok") => {
        this.done({ kind, parentId: parent.id, callId: parent.callId, label, plain, technical, startMs: at, endMs: at + dur }, status);
        at += dur;
      };
      child(
        "rag.embed",
        d.embedder.ok ? "Turned the question into a meaning fingerprint" : "Could not read the meaning",
        d.embedder.ok ? "The search words were turned into numbers that capture their meaning." : "Meaning search was not available, so only keywords and codes were used.",
        d.timings.embedMs,
        { model: d.embedder.model, dimensions: d.embedder.dimensions, duration_ms: d.timings.embedMs },
        d.embedder.ok ? "ok" : "error",
      );
      child(
        "rag.search",
        `Found ${d.found.docs + d.found.files} candidate passages`,
        `Looked in the document index by ${d.retrievers.map((r) => ({ dense: "meaning", text: "keywords", codes: "exact codes" })[r] ?? r).join(", ")}, and merged the lists.`,
        d.timings.searchMs,
        { collections: d.collections, retrievers: d.retrievers, fusion: d.fusion, candidates: d.candidates, duration_ms: d.timings.searchMs },
      );
      if (d.reranker) {
        child(
          "rag.rerank",
          d.reranker.ran ? "Put the best passages first" : "Could not rerank",
          d.reranker.ran ? "A second model read each passage next to the question and reordered them." : "Reranking failed, so the merged order was kept.",
          d.timings.rerankMs ?? 0,
          { model: d.reranker.model, top_n: d.reranker.topN, floor: d.reranker.floor, dropped: d.reranker.dropped, duration_ms: d.timings.rerankMs },
          d.reranker.ran ? "ok" : "error",
        );
      }
    } else {
      Object.assign(facts, { scores: "not measured", ...(t.totalMs === undefined ? {} : { total_ms: t.totalMs }) });
    }
    this.update(parent, {
      label: `Searched ${t.source === "guides" ? "the user guides" : t.source === "api" ? "the API documents" : t.source === "files" ? "the attached files" : "the documents"}`,
      details: { ...parent.details, query: t.query, found: t.hits.length },
      technical: { ...parent.technical, ...facts },
      hits: t.hits,
    });
  }

  /** At the end: which passages the answer cited (from the [S#] marks, never guessed). */
  used(found: string[], cited: string[]): void {
    if (!found.length) return;
    const at = this.now();
    this.done({
      kind: "rag.select",
      label: `Used ${cited.length} of ${found.length} passages`,
      plain: cited.length ? `The answer cites ${cited.length} of the ${found.length} passages found.` : "The answer did not cite any of the passages found.",
      details: { found: found.length, used: cited.length },
      used: cited,
      startMs: at,
      endMs: at,
    });
  }

  /** The answer ended: close what is still open. */
  finish(status: "ok" | "error" | "cancelled", error?: string): void {
    for (const s of this.list) {
      if (s.status === "running" && s !== this.answer) this.end(s, status === "ok" ? "cancelled" : status);
    }
    if (this.answer) this.end(this.answer, status, error ? { error: { plain: clean(error, 300) } } : {});
    else if (status !== "ok") {
      const at = this.now();
      this.done({ kind: "answer", label: status === "cancelled" ? "Stopped" : "The answer failed", plain: error ? clean(error, 300) : undefined, startMs: at, endMs: at }, status);
    }
    if (this.dropped) {
      const last = this.list.at(-1);
      if (last) this.update(last, { technical: { ...last.technical, steps_not_shown: this.dropped } });
    }
  }

  /** What to save with the message. */
  spans(): TraceSpan[] {
    return this.list.map((s) => ({ ...s }));
  }
}

export { HIDDEN };
