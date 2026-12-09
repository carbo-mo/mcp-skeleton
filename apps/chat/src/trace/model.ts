import type { SpanKind, SpanStatus, TraceSpan } from "@/lib/trace/types";
import { APP } from "@/config/app";

/** The places in the Trace World. One per part of the system. */
export type StationId = "gate" | "tower" | "library" | "dock" | "warehouse" | "office" | "desk" | "pier";

export const STATIONS: { id: StationId; name: string; about: string }[] = [
  { id: "gate", name: "Chat Gate", about: "Where your question comes in from the chat." },
  { id: "tower", name: "Thinking Tower", about: "The AI model: it reads your question, plans, and decides what to look up." },
  { id: "library", name: "Library", about: "Document search: the user guides, the API documents and any files you attached." },
  { id: "dock", name: "MCP Dock", about: `The MCP server: a safe doorway between the AI and ${APP.apiName}. The AI never reaches ${APP.apiName} any other way.` },
  { id: "warehouse", name: `${APP.apiName} Warehouse`, about: `${APP.apiName}, where the records live. Each request gets a numbered bay.` },
  { id: "office", name: "Chart and Plan Office", about: "Where charts and plans are drawn from the results." },
  { id: "desk", name: "Confirm Desk", about: "Changes wait here until a signed-in person presses Confirm. The AI cannot save anything on its own." },
  { id: "pier", name: "Answer Pier", about: "The finished answer leaves here for the chat." },
];

const STATION_OF: Record<SpanKind, StationId> = {
  question: "gate",
  llm: "tower",
  plan: "office",
  chart: "office",
  "rag.tool": "library",
  "rag.embed": "library",
  "rag.search": "library",
  "rag.rerank": "library",
  "rag.select": "library",
  "file.read": "library",
  "mcp.tool": "dock",
  "api.endpoint": "warehouse",
  confirm: "desk",
  answer: "pier",
};

export const stationOf = (kind: SpanKind): StationId => STATION_OF[kind];

const KINDS = new Set(Object.keys(STATION_OF));
const STATUSES = new Set<SpanStatus>(["running", "ok", "error", "cancelled"]);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** A span from the stream or the database, or undefined when it is malformed (it is then dropped quietly). */
export function spanOf(v: unknown): TraceSpan | undefined {
  if (!isObj(v)) return undefined;
  if (typeof v.id !== "string" || typeof v.turnId !== "string" || typeof v.label !== "string") return undefined;
  if (!KINDS.has(v.kind as string) || !STATUSES.has(v.status as SpanStatus) || !num(v.startMs)) return undefined;
  if (v.endMs !== undefined && !num(v.endMs)) return undefined;
  return v as unknown as TraceSpan;
}

export interface Turn {
  turnId: string;
  /** In start order. */
  spans: TraceSpan[];
  /** The answer ended (or was cut off). Spans still "running" then never finished. */
  ended: boolean;
}

export interface TraceState {
  /** Oldest first, at most MAX_TURNS. */
  turns: Turn[];
}

export const MAX_TURNS = 20;
export const MAX_SPANS = 200;
export const NO_TRACE: TraceState = { turns: [] };

const byStart = (a: TraceSpan, b: TraceSpan) => a.startMs - b.startMs || a.id.localeCompare(b.id);

/** Adds or replaces one span (last write wins), whatever order spans arrive in. */
export function addSpan(state: TraceState, raw: unknown): TraceState {
  const span = spanOf(raw);
  if (!span) return state;
  const i = state.turns.findIndex((t) => t.turnId === span.turnId);
  const turn: Turn = i >= 0 ? state.turns[i]! : { turnId: span.turnId, spans: [], ended: false };
  const at = turn.spans.findIndex((s) => s.id === span.id);
  if (at < 0 && turn.spans.length >= MAX_SPANS) return state;
  const spans = at >= 0 ? turn.spans.map((s, k) => (k === at ? span : s)) : [...turn.spans, span];
  const next: Turn = { ...turn, spans: spans.sort(byStart) };
  const turns = i >= 0 ? state.turns.map((t, k) => (k === i ? next : t)) : [...state.turns, next].slice(-MAX_TURNS);
  return { turns };
}

/** The saved traces of a conversation that was opened. */
export function restore(traces: unknown[][]): TraceState {
  let state = NO_TRACE;
  for (const spans of traces.slice(-MAX_TURNS)) for (const s of spans) state = addSpan(state, s);
  return { turns: state.turns.map((t) => ({ ...t, ended: true })) };
}

export const endTurns = (state: TraceState): TraceState => ({ turns: state.turns.map((t) => (t.ended ? t : { ...t, ended: true })) });

/** A span that never finished because the answer ended first. */
export const unfinished = (s: TraceSpan, turn: Turn) => s.status === "running" && turn.ended;

export const children = (spans: TraceSpan[], parent: TraceSpan) => spans.filter((s) => s.parentId === parent.id);
export const atStation = (spans: TraceSpan[], station: StationId) => spans.filter((s) => stationOf(s.kind) === station);
export const durationOf = (s: TraceSpan) => (s.endMs === undefined ? undefined : s.endMs - s.startMs);

/** "Searched 2 documents, made 3 lookups, used 2 passages · 4.1 s" */
export function summaryOf(spans: TraceSpan[]): string {
  const searches = spans.filter((s) => s.kind === "rag.tool").length;
  const lookups = spans.filter((s) => s.kind === "mcp.tool").length;
  const requests = spans.filter((s) => s.kind === "api.endpoint").length;
  const used = spans.filter((s) => s.kind === "rag.select").reduce((n, s) => n + (s.used?.length ?? 0), 0);
  const end = Math.max(0, ...spans.map((s) => s.endMs ?? s.startMs));
  const parts = [
    searches ? `searched the documents${searches > 1 ? ` ${searches} times` : ""}` : "",
    lookups ? `made ${lookups} ${APP.apiName} lookup${lookups === 1 ? "" : "s"}${requests > lookups ? ` (${requests} requests)` : ""}` : "",
    searches ? `used ${used} passage${used === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  const text = parts.length ? parts.join(", ") : "answered from what it already knew";
  return `${text[0]!.toUpperCase()}${text.slice(1)} · ${(end / 1000).toFixed(1)} s`;
}

/**
 * The trace as it stood `t` ms into the answer, for replay: spans not started yet are left out, and spans
 * that had started but not finished are shown running. Replaying to the end gives the live result.
 */
export function traceAt(spans: TraceSpan[], t: number): TraceSpan[] {
  return spans
    .filter((s) => s.startMs <= t)
    .map((s) => (s.endMs !== undefined && s.endMs > t ? { ...s, status: "running" as const, endMs: undefined } : s));
}

/** The span the robot should be at, at time `t`: the latest that is running, else the latest started. */
export function activeAt(spans: TraceSpan[], t = Infinity): TraceSpan | undefined {
  const seen = traceAt(spans, t);
  const running = seen.filter((s) => s.status === "running" && s.kind !== "answer");
  return running.at(-1) ?? seen.at(-1);
}

/**
 * Why a trace is incomplete, or "" when it is whole: the answer failed or was stopped, or the stream was cut
 * before some steps finished. Shown so nobody reads a partial trace as the full story.
 */
export function partialWhy(spans: TraceSpan[], ended: boolean): string {
  const answer = spans.findLast((s) => s.kind === "answer");
  if (answer?.status === "cancelled") return "The answer was stopped, so the trace ends early.";
  if (answer?.status === "error") return "The answer failed, so the trace ends early.";
  if (ended && spans.some((s) => s.status === "running")) return "The connection ended before every step reported back, so some steps are missing their end.";
  if (ended && !answer) return "The trace ends before the answer was written.";
  return "";
}
