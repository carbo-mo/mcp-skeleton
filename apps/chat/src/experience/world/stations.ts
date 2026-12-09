import type { RagHit, TraceSpan } from "@/lib/trace/types";
import { atStation, type StationId } from "@/trace/model";

/**
 * Where the Trace World stations stand. Pure numbers: no three.js, so it can be tested.
 * They sit on a pier in front of the scenery, in the part of the picture the chat does not cover:
 * a loop from the Chat Gate round to the Answer Pier.
 */
export const DECK_Y = -1.9;
/** Two staggered rows, so no station hides another's sign. */
export const STATION_POS: Record<StationId, [number, number]> = {
  gate: [-2.4, -4.4],
  tower: [-3.6, -7.2],
  library: [-1.2, -7.4],
  dock: [1.2, -7.4],
  warehouse: [3.6, -7.2],
  office: [2.4, -4.4],
  desk: [0.8, -4.2],
  pier: [-0.8, -4.2],
};
export const DECK: { x: number; z: number; w: number; d: number } = { x: 0, z: -5.8, w: 9.2, d: 4.8 };
export const LOOP: StationId[] = ["gate", "tower", "library", "dock", "warehouse", "office", "desk", "pier"];

/** Where the robot hovers when it visits a station: just in front of it. */
export function visitPoint(id: StationId, scale: number): [number, number, number] {
  const [x, z] = STATION_POS[id];
  return [x, DECK_Y + 0.25 + 1.25 * scale, z + 0.75];
}

/** The legs of the journey: one per move from a station to the next one the answer used. */
export function legs(route: StationId[]): [StationId, StationId][] {
  const out: [StationId, StationId][] = [];
  for (let i = 1; i < route.length; i++) if (route[i] !== route[i - 1]) out.push([route[i - 1]!, route[i]!]);
  return out;
}

/** The order of stations visited, step by step (stations can repeat: Tower → Library → Tower → Pier). */
export function journey(spans: TraceSpan[], station: (s: TraceSpan) => StationId): StationId[] {
  const out: StationId[] = [];
  for (const s of spans.filter((x) => !x.parentId || x.kind === "api.endpoint")) {
    const st = station(s);
    if (out.at(-1) !== st) out.push(st);
  }
  return out;
}

export type Light = "idle" | "busy" | "done" | "error";
/** One light per station: what happened there. */
export function lightOf(spans: TraceSpan[], id: StationId): Light {
  const here = atStation(spans, id);
  if (!here.length) return "idle";
  if (here.some((s) => s.status === "error")) return "error";
  if (here.some((s) => s.status === "running")) return "busy";
  return "done";
}

export const MAX_DOORS = 8;
export interface Door {
  number: number;
  status: TraceSpan["status"];
  /** More requests than doors: the last door stands for the rest. */
  more: number;
}
/** The Warehouse bay doors: one per API request, in the order they started. */
export function doorsOf(spans: TraceSpan[]): Door[] {
  const bays = spans.filter((s) => s.kind === "api.endpoint");
  const shown = bays.slice(0, MAX_DOORS);
  return shown.map((s, i) => {
    const rest = i === MAX_DOORS - 1 ? bays.slice(MAX_DOORS - 1) : [s];
    const status = rest.some((r) => r.status === "error") ? "error" : rest.some((r) => r.status === "running") ? "running" : s.status;
    return { number: i + 1, status, more: rest.length - 1 };
  });
}

/** Requests running at the same time: one courier drone each (only at full quality). */
export const couriers = (spans: TraceSpan[]) => spans.filter((s) => s.kind === "api.endpoint" && s.status === "running").length;

export interface Dot {
  id: string;
  x: number;
  z: number;
  used: boolean;
}
/**
 * The passages found, as dots round the Library: the better the score, the nearer the middle. Distance only
 * says how good the match was; it is not a real position in the index. Order goes round the circle by rank.
 */
export function similarityLayout(hits: RagHit[], used: string[], radius = 0.55): Dot[] {
  const scores = hits.map((h) => h.score ?? 0);
  const top = Math.max(...scores, 0);
  const low = Math.min(...scores, top);
  const span = top - low || 1;
  return hits.map((h, i) => {
    const score = h.score ?? low;
    // Best match at 0.25 of the radius, worst at the edge; with no scores, all on one ring.
    const r = h.score === null ? radius * 0.7 : radius * (0.25 + 0.75 * ((top - score) / span));
    const a = (i / Math.max(1, hits.length)) * Math.PI * 2 - Math.PI / 2;
    return { id: h.id, x: Math.cos(a) * r, z: Math.sin(a) * r, used: used.includes(h.id) };
  });
}

/** What the robot carries on the way: it follows the kind of step it is doing. */
export type Cargo = "none" | "card" | "crate" | "chart" | "stamp" | "letter";
export function cargoOf(kind: TraceSpan["kind"] | undefined): Cargo {
  switch (kind) {
    case "rag.tool": case "rag.embed": case "rag.search": case "rag.rerank": case "rag.select": case "file.read":
      return "card";
    case "mcp.tool": case "api.endpoint":
      return "crate";
    case "chart": case "plan":
      return "chart";
    case "confirm":
      return "stamp";
    case "answer":
      return "letter";
    default:
      return "none";
  }
}

/**
 * A leg of the robot's trip as an arc above the deck: start, the lifted middle, end. Heights take turns by leg
 * number, so routes that cross pass over each other instead of merging into one line.
 */
export function arcOf(from: StationId, to: StationId, n: number): [number, number, number][] {
  const [ax, az] = STATION_POS[from];
  const [bx, bz] = STATION_POS[to];
  const lift = [0.3, 0.55, 0.8][n % 3]!;
  const y = DECK_Y + 0.06;
  return [[ax, y, az + 0.38], [(ax + bx) / 2, y + lift * 2, (az + bz) / 2 + 0.38], [bx, y, bz + 0.38]];
}

/** A point along a leg's arc (t 0–1): the same quadratic curve the scene draws. */
export function alongArc(arc: [number, number, number][], t: number): [number, number, number] {
  const [a, c, b] = arc as [[number, number, number], [number, number, number], [number, number, number]];
  const u = 1 - t;
  return [0, 1, 2].map((k) => u * u * a[k]! + 2 * u * t * c[k]! + t * t * b[k]!) as [number, number, number];
}

/** Which way the robot faces along a leg (t 0–1): flat on the deck, length 1. */
export function headingOnArc(arc: [number, number, number][], t: number): [number, number] {
  const [a, c, b] = arc as [[number, number, number], [number, number, number], [number, number, number]];
  const dx = 2 * (1 - t) * (c[0] - a[0]) + 2 * t * (b[0] - c[0]);
  const dz = 2 * (1 - t) * (c[2] - a[2]) + 2 * t * (b[2] - c[2]);
  const n = Math.hypot(dx, dz) || 1;
  return [dx / n, dz / n];
}

/** "Robot's eyes": the camera behind and above the robot (far enough to see it whole and the station ahead), looking a little ahead and down. */
export function chaseView(robot: [number, number, number], heading: [number, number]): { eye: [number, number, number]; look: [number, number, number] } {
  const [hx, hz] = heading;
  return {
    eye: [robot[0] - hx * 4.2, robot[1] + 2.4, robot[2] - hz * 4.2],
    look: [robot[0] + hx * 2.4, robot[1] - 0.7, robot[2] + hz * 2.4],
  };
}
