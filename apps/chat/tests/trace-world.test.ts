import { describe, expect, it } from "vitest";
import type { RagHit, TraceSpan } from "../src/lib/trace/types";
import { stationOf } from "../src/trace/model";
import { DECK, LOOP, MAX_DOORS, STATION_POS, cargoOf, chaseView, couriers, headingOnArc, arcOf, doorsOf, journey, legs, lightOf, similarityLayout, visitPoint } from "../src/experience/world/stations";

const span = (id: string, kind: TraceSpan["kind"], status: TraceSpan["status"] = "ok", extra: Partial<TraceSpan> = {}): TraceSpan => ({ id, turnId: "t", kind, label: id, startMs: 0, status, ...extra });
const hit = (id: string, score: number | null, rank: number): RagHit => ({ id, document: "d", section: "s", score, rankAfter: rank });

describe("trace world layout", () => {
  it("has one place per station, inside the deck and apart from each other", () => {
    expect(LOOP).toHaveLength(8);
    const spots = Object.values(STATION_POS);
    for (const [x, z] of spots) {
      expect(Math.abs(x)).toBeLessThanOrEqual(DECK.w / 2 - 0.5);
      expect(Math.abs(z - DECK.z)).toBeLessThanOrEqual(DECK.d / 2 - 0.4);
    }
    for (const a of spots) for (const b of spots) if (a !== b) expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(1.2);
    expect(visitPoint("library", 0.3)[2]).toBeGreaterThan(STATION_POS.library[1]);
  });

  it("follows the answer from station to station, and back again", () => {
    const spans = [span("q", "question"), span("l1", "llm"), span("s", "rag.tool"), span("e", "rag.embed", "ok", { parentId: "s" }), span("l2", "llm"), span("a", "answer")];
    const trip = journey(spans, (s) => stationOf(s.kind));
    expect(trip).toEqual(["gate", "tower", "library", "tower", "pier"]);
    expect(legs(trip)).toEqual([["gate", "tower"], ["tower", "library"], ["library", "tower"], ["tower", "pier"]]);
  });

  it("lights each station with what happened there", () => {
    const spans = [span("m", "mcp.tool"), span("b1", "api.endpoint", "error"), span("b2", "api.endpoint", "running")];
    expect([lightOf(spans, "dock"), lightOf(spans, "warehouse"), lightOf(spans, "library")]).toEqual(["done", "error", "idle"]);
    expect(couriers(spans)).toBe(1);
  });

  it("opens one door per request, and the last door stands for any beyond eight", () => {
    const bays = Array.from({ length: 11 }, (_, i) => span(`b${i}`, "api.endpoint", i === 9 ? "error" : "ok"));
    const doors = doorsOf(bays);
    expect(doors).toHaveLength(MAX_DOORS);
    expect(doors.at(-1)).toEqual({ number: 8, status: "error", more: 3 });
    expect(doors[0]).toEqual({ number: 1, status: "ok", more: 0 });
  });

  it("puts better scores nearer the middle, and marks the passages used", () => {
    const dots = similarityLayout([hit("S1", 0.9, 1), hit("S2", 0.5, 2), hit("S3", 0.1, 3)], ["S2"]);
    const r = dots.map((d) => Math.hypot(d.x, d.z));
    expect(r[0]).toBeLessThan(r[1]!);
    expect(r[1]).toBeLessThan(r[2]!);
    expect(dots.map((d) => d.used)).toEqual([false, true, false]);
    const flat = similarityLayout([hit("S1", null, 1), hit("S2", null, 2)], []);
    expect(Math.hypot(flat[0]!.x, flat[0]!.z)).toBeCloseTo(Math.hypot(flat[1]!.x, flat[1]!.z));
  });

  it("carries what the step is about", () => {
    expect(["rag.rerank", "api.endpoint", "chart", "confirm", "answer", "llm"].map((k) => cargoOf(k as TraceSpan["kind"]))).toEqual(["card", "crate", "chart", "stamp", "letter", "none"]);
  });

  it("faces along each leg, and puts the robot's-eyes camera behind and above it", () => {
    const arc = arcOf("gate", "warehouse", 1);
    const [hx, hz] = headingOnArc(arc, 0.5);
    expect(Math.hypot(hx, hz)).toBeCloseTo(1);
    const [gx, gz] = STATION_POS.gate;
    const [wx, wz] = STATION_POS.warehouse;
    expect(hx * (wx - gx) + hz * (wz - gz)).toBeGreaterThan(0);
    const v = chaseView([1, 0, -5], [0, -1]);
    expect(v.eye[2]).toBeGreaterThan(-5);
    expect(v.eye[1]).toBeGreaterThan(0);
    expect(v.look[2]).toBeLessThan(-5);
  });
});
