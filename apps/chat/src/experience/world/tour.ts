import type { SpanKind, TraceSpan } from "@/lib/trace/types";
import { STATIONS, stationOf, type StationId } from "@/trace/model";
import { APP } from "../../config/app";

/**
 * The robot's tour of an answer: one stop per step, walked at a relaxed pace so a person can follow it, even
 * after the answer has finished. Pure: no three.js, no clock of its own (the scene advances it).
 */
export interface Stop {
  station: StationId;
  /** The kind of step: sets what the robot carries. */
  kind: SpanKind;
  /** The spans this stop shows. Empty for the walk back through the Dock. */
  spans: string[];
  failed: boolean;
  /** What the robot is doing here, in plain words. */
  caption: string;
  /** How long it stays (seconds), before the pace is applied. */
  stay: number;
}

export const WALK_S = 1.5;
export const STAY_S = 1.5;
/** More stops than this still ahead (a long answer): the robot goes twice as fast until it catches up. */
export const CATCH_UP_AFTER = 8;

// "Which passages were used" is worked out after the answer is written: the flat trace shows it, the tour does not
// walk back to the Library for it.
const shown = (s: TraceSpan) => s.kind !== "rag.select" && (!s.parentId || s.kind === "api.endpoint" || s.kind === "confirm");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function captionOf(station: StationId, spans: TraceSpan[]): string {
  if (station === "warehouse") {
    if (spans.length === 1) {
      const s = spans[0]!;
      return s.status === "error" ? `${(s.plain ?? s.label).replace(/\.$/, "")}, but got no good answer.` : s.plain ?? s.label;
    }
    const failed = spans.filter((s) => s.status === "error").length;
    const retried = spans.filter((s) => Number(s.details?.retries ?? 0) > 0).length;
    const tail = [retried ? `${plural(retried, "request")} had to be tried again` : "", failed ? `${failed} got no good answer` : ""].filter(Boolean).join(", ");
    // How many ran at once at the busiest moment: a lookup often reads one record first, then several together.
    const most = Math.max(...spans.map((a) => spans.filter((b) => b.startMs <= a.startMs && (b.endMs ?? Infinity) > a.startMs).length));
    const together = most === spans.length ? `${plural(spans.length, "question")}, all at the same time` : most > 1 ? `${plural(spans.length, "question")}, up to ${most} at the same time` : `${plural(spans.length, "question")}, one after another`;
    return `Asked ${APP.apiName} ${together}${tail ? `; ${tail}` : ""}.`;
  }
  const s = spans.at(-1)!;
  if (s.kind === "answer" && s.status === "cancelled") return "The answer was stopped here, before it was finished.";
  if (s.status === "error") return `${s.label}: it didn't work. ${s.error?.plain ?? ""}`.trim();
  return s.plain ?? s.label;
}

/** The stops of an answer, in the order the steps started. Steps at the same station one after another are one stop. */
export function stopsOf(spans: TraceSpan[]): Stop[] {
  const steps = spans.filter(shown).slice().sort((a, b) => a.startMs - b.startMs);
  const groups: { station: StationId; spans: TraceSpan[] }[] = [];
  for (const s of steps) {
    const station = stationOf(s.kind);
    const last = groups.at(-1);
    if (last?.station === station) last.spans.push(s);
    else groups.push({ station, spans: [s] });
  }
  const out: Stop[] = [];
  groups.forEach((g, i) => {
    out.push({
      station: g.station,
      kind: g.spans[0]!.kind,
      spans: g.spans.map((s) => s.id),
      failed: g.spans.some((s) => s.status === "error"),
      caption: captionOf(g.station, g.spans),
      stay: g.station === "warehouse" ? Math.min(3, STAY_S + 0.3 * (g.spans.length - 1)) : STAY_S,
    });
    // The API's records go back to the AI through the MCP server: the robot walks back through the Dock.
    if (g.station === "warehouse" && groups[i + 1] && groups[i + 1]!.station !== "dock") {
      const bad = g.spans.every((s) => s.status === "error");
      const caption = bad ? "Carried the problem back through the MCP Dock, so the AI can decide what to do." : `Carried what ${APP.apiName} sent back through the MCP Dock to the AI.`;
      out.push({ station: "dock", kind: "mcp.tool", spans: [], failed: false, caption, stay: 0.8 });
    }
  });
  return out;
}

export interface Tour {
  /** The stop the robot is at, or walking to. */
  index: number;
  /** Seconds into this stop: walking first, then staying. */
  t: number;
  done: boolean;
}

export type Phase = "walk" | "stay" | "wait" | "done";
export const START: Tour = { index: 0, t: WALK_S, done: false };

/** Moves the tour on by dt seconds. `live`: the answer is still being made, so more stops may come. */
export function advance(tour: Tour, stops: Stop[], dt: number, live: boolean): Tour {
  if (tour.done || !stops.length) return tour.done || live ? tour : { ...tour, done: true };
  let { index, t } = tour;
  index = Math.min(index, stops.length - 1);
  let left = dt;
  for (let guard = 0; guard < 64 && left > 0; guard++) {
    const pace = stops.length - 1 - index > CATCH_UP_AFTER ? 2 : 1;
    const length = WALK_S + stops[index]!.stay;
    const need = (length - t) / pace;
    if (left < need) return { index, t: t + left * pace, done: false };
    left -= need;
    if (index < stops.length - 1) {
      index++;
      t = 0;
    } else {
      return live ? { index, t: length, done: false } : { index, t: length, done: true };
    }
  }
  return { index, t, done: false };
}

/** Where the robot is in its stop: walking there (progress 0–1), staying, or waiting for the next step. */
export function phaseOf(tour: Tour, stops: Stop[], live: boolean): { phase: Phase; progress: number } {
  if (tour.done) return { phase: "done", progress: 1 };
  const stop = stops[Math.min(tour.index, stops.length - 1)];
  if (!stop) return { phase: "wait", progress: 1 };
  if (tour.index > 0 && tour.t < WALK_S) return { phase: "walk", progress: tour.t / WALK_S };
  return { phase: live && tour.index === stops.length - 1 && tour.t >= WALK_S + stop.stay ? "wait" : "stay", progress: 1 };
}

/** One line on what a station is, for the first time the robot visits it. */
export const introOf = (station: StationId) => STATIONS.find((s) => s.id === station)!.about;
