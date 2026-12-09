import type { Fact, TraceSpan } from "@/lib/trace/types";
import { JARGON } from "@/lib/trace/words";
import { STATIONS, atStation, stationOf, type StationId } from "./model";

/** How much a person wants to see. Simple: plain sentences. Details: a few named facts. Technical: everything recorded. */
export type Level = "simple" | "details" | "technical";
export const LEVELS: { id: Level; name: string }[] = [
  { id: "simple", name: "Simple" },
  { id: "details", name: "Details" },
  { id: "technical", name: "Technical" },
];
export const LEVEL_KEY = "app-trace-level";
export const levelOf = (v: unknown): Level => (v === "details" || v === "technical" ? v : "simple");

export function fmtMs(ms: number | undefined): string {
  if (ms === undefined) return "still running";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

const NAMES: Record<string, string> = {
  query: "Searched for",
  found: "Passages found", used: "Passages used", request: "Request", items: "Items received", retries: "Retries",
  words: "Words", files: "Files", decided: "Decided to", source: "Where", top_n: "How many", limit: "How many",
};
const nameOf = (k: string) => NAMES[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const show = (v: Fact | string[]): string =>
  Array.isArray(v) ? v.join(", ") : v === null ? "none" : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);

/** The facts to list for a span at a level, as [name, value] pairs. Simple lists none: its sentence says it. */
export function factsFor(span: TraceSpan, level: Level): [string, string][] {
  if (level === "simple") return [];
  const out: [string, string][] = Object.entries(span.details ?? {}).map(([k, v]) => [nameOf(k), show(v)]);
  if (level === "technical") {
    for (const [k, v] of Object.entries(span.technical ?? {})) out.push([k, show(v)]);
    if (span.endMs !== undefined) out.push(["duration_ms", String(span.endMs - span.startMs)]);
  }
  return out;
}

/** What a station did, in one sentence, for the strip and the screen-reader summary. */
export function stationLine(spans: TraceSpan[], station: StationId): string {
  const here = atStation(spans, station).filter((s) => !s.parentId || station === "warehouse");
  if (!here.length) return "Not used for this answer";
  const failed = here.filter((s) => s.status === "error").length;
  const running = here.some((s) => s.status === "running");
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const base =
    station === "warehouse" ? count(here.length, "request")
    : station === "dock" ? count(here.length, "lookup")
    : station === "library" ? count(here.filter((s) => s.kind === "rag.tool" || s.kind === "file.read").length, "search", "searches")
    : station === "tower" ? count(here.filter((s) => s.kind === "llm").length, "round")
    : here.at(-1)!.label;
  return `${base}${running ? ", working" : ""}${failed ? `, ${failed} didn't work` : ""}`;
}

/** Stations the answer went through, in the order it first reached them. */
export function route(spans: TraceSpan[]): StationId[] {
  const seen: StationId[] = [];
  for (const s of spans) {
    const st = stationOf(s.kind);
    if (!seen.includes(st)) seen.push(st);
  }
  return seen;
}

export const stationName = (id: StationId) => STATIONS.find((s) => s.id === id)!.name;

export interface Bay {
  span: TraceSpan;
  /** 1, 2, 3… in the order the requests started. */
  number: number;
  /** Position inside the tool call, 0–1, for the small timeline. */
  left: number;
  width: number;
  /** Requests that overlapped in time with this one: they ran at the same time. */
  together: number;
}

/** The API requests of one lookup, laid out on its own timeline. */
export function baysOf(spans: TraceSpan[], tool: TraceSpan): Bay[] {
  const mine = spans.filter((s) => s.kind === "api.endpoint" && s.parentId === tool.id);
  const start = tool.startMs;
  const end = Math.max(tool.endMs ?? start, ...mine.map((s) => s.endMs ?? s.startMs), start + 1);
  const total = end - start;
  return mine.map((s, i) => {
    const sEnd = s.endMs ?? end;
    return {
      span: s,
      number: i + 1,
      left: (s.startMs - start) / total,
      width: Math.max(0.01, (sEnd - s.startMs) / total),
      together: mine.filter((o) => o !== s && o.startMs < sEnd && (o.endMs ?? end) > s.startMs).length,
    };
  });
}

/** "Moved up from 23rd to 1st" when reranking changed a passage's place. */
export function movement(rankBefore: number | undefined, rankAfter: number): string {
  if (!rankBefore || rankBefore === rankAfter) return "";
  return rankBefore > rankAfter ? `up from #${rankBefore}` : `down from #${rankBefore}`;
}

/**
 * A visual summary of the search words: a 6×4 grid of shades worked out from the words. It is NOT the real
 * embedding (those numbers never leave the server); the same words always give the same picture.
 */
export function fingerprint(text: string, cells = 24): number[] {
  let h = 2166136261;
  const out: number[] = [];
  for (let i = 0; i < cells; i++) {
    for (const c of `${i}:${text.toLowerCase()}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    out.push(((h >>> 0) % 1000) / 1000);
  }
  return out;
}

/** The jargon words a station's panel uses, with their meanings. */
export function jargonFor(station: StationId, level: Level): [string, string][] {
  if (level === "simple") return [];
  const words: Record<StationId, string[]> = {
    gate: [], tower: [], office: [], desk: [], pier: [],
    library: ["hybrid", "embedding", "reranked", "score"],
    dock: ["endpoint"],
    warehouse: ["endpoint", "retry"],
  };
  return words[station].map((w) => [w, JARGON[w]!]);
}

/** One row per step for the table view. */
export function tableRows(spans: TraceSpan[], level: Level) {
  return spans.map((s) => ({
    id: s.id,
    child: Boolean(s.parentId),
    station: stationName(stationOf(s.kind)),
    step: s.label,
    started: fmtMs(s.startMs),
    took: s.endMs === undefined ? "still running" : fmtMs(s.endMs - s.startMs),
    status: s.status === "ok" ? "Done" : s.status === "error" ? "Didn't work" : s.status === "cancelled" ? "Stopped" : "Running",
    note: [s.measured === false ? "practice data" : "", ...factsFor(s, level).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join(" · "),
  }));
}
