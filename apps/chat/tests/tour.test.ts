import { describe, expect, it } from "vitest";
import type { TraceSpan } from "../src/lib/trace/types";
import { CATCH_UP_AFTER, START, STAY_S, WALK_S, advance, introOf, phaseOf, stopsOf, type Stop, type Tour } from "../src/experience/world/tour";
import { alongArc, arcOf } from "../src/experience/world/stations";
import { traceScript } from "../src/events/trace-demo";

let clock = 0;
const span = (id: string, kind: TraceSpan["kind"], extra: Partial<TraceSpan> = {}): TraceSpan => ({ id, turnId: "t", kind, label: id, plain: `${id} plain`, startMs: clock++, status: "ok", ...extra });

/** Runs the tour in small steps, like frames. */
function run(tour: Tour, stops: Stop[], seconds: number, live: boolean): Tour {
  for (let t = 0; t < seconds; t += 0.05) tour = advance(tour, stops, 0.05, live);
  return tour;
}

describe("the robot's tour", () => {
  const answer = () => {
    clock = 0;
    return [
      span("q", "question"),
      span("l1", "llm"),
      span("m", "mcp.tool"),
      span("b1", "api.endpoint", { parentId: "m", details: { retries: 1 } }),
      span("b2", "api.endpoint", { parentId: "m", status: "error" }),
      span("b3", "api.endpoint", { parentId: "m" }),
      span("l2", "llm"),
      span("a", "answer"),
    ];
  };

  it("makes one stop per step, with parallel requests as one Warehouse stop and the walk back through the Dock", () => {
    const stops = stopsOf(answer());
    expect(stops.map((s) => s.station)).toEqual(["gate", "tower", "dock", "warehouse", "dock", "tower", "pier"]);
    const bay = stops[3]!;
    expect(bay.spans).toEqual(["b1", "b2", "b3"]);
    expect(bay.failed).toBe(true);
    expect(bay.caption).toBe("Asked Example API 3 questions, all at the same time; 1 request had to be tried again, 1 got no good answer.");
    expect(bay.stay).toBeCloseTo(STAY_S + 0.6);
    expect(stops[4]!.spans).toEqual([]);
    expect(stops[1]!.caption).toBe("l1 plain");
  });

  it("says how many API requests really ran together", () => {
    clock = 0;
    const at = (id: string, startMs: number, endMs: number) => span(id, "api.endpoint", { parentId: "m", startMs, endMs });
    const look = [span("m", "mcp.tool", { startMs: 0 }), at("ship", 0, 900), at("q1", 900, 1500), at("q2", 900, 1600), at("q3", 900, 1700), at("page2", 1600, 2000)];
    expect(stopsOf(look)[1]!.caption).toBe("Asked Example API 5 questions, up to 3 at the same time.");
    const together = [span("m", "mcp.tool", { startMs: 0 }), at("a", 0, 500), at("b", 0, 600)];
    expect(stopsOf(together)[1]!.caption).toBe("Asked Example API 2 questions, all at the same time.");
    expect(stopsOf([span("x", "answer", { status: "cancelled", label: "Stopped" })])[0]!.caption).toMatch(/stopped/);
  });

  it("walks then stays: about 3 seconds a step", () => {
    const stops = stopsOf(answer());
    let tour = run(START, stops, STAY_S - 0.1, false);
    expect(tour.index).toBe(0);
    tour = run(tour, stops, 0.2 + WALK_S / 2, false);
    expect(tour.index).toBe(1);
    expect(phaseOf(tour, stops, false).phase).toBe("walk");
    tour = run(tour, stops, WALK_S / 2 + 0.1, false);
    expect(phaseOf(tour, stops, false).phase).toBe("stay");
  });

  it("waits at the last stop while the answer is still being made, then carries on", () => {
    const all = stopsOf(answer());
    const sofar = all.slice(0, 3);
    let tour = run(START, sofar, 20, true);
    expect(tour).toMatchObject({ index: 2, done: false });
    expect(phaseOf(tour, sofar, true).phase).toBe("wait");
    tour = run(tour, all, 0.5, true);
    expect(tour.index).toBe(3);
  });

  it("keeps touring after the answer is done, and then finishes", () => {
    const stops = stopsOf(answer());
    let tour = run(START, stops, 6, false);
    expect(tour.done).toBe(false);
    tour = run(tour, stops, 30, false);
    expect(tour.done).toBe(true);
    expect(phaseOf(tour, stops, false).phase).toBe("done");
  });

  it("goes twice as fast when far behind, and back to the relaxed pace once close", () => {
    clock = 0;
    const many = stopsOf([span("q", "question"), ...Array.from({ length: 16 }, (_, i) => span(`x${i}`, i % 2 ? "llm" : "rag.tool")), span("a", "answer")]);
    expect(many.length - 1).toBeGreaterThan(CATCH_UP_AFTER);
    // 2.25 s of real time is 4.5 s of tour: one whole stop and the walk of the next.
    const fast = run({ index: 1, t: 0, done: false }, many, (WALK_S + STAY_S) * 0.75, false);
    expect(fast.index).toBe(2);
    expect(fast.t).toBeGreaterThan(WALK_S - 0.2);
    const near = { index: many.length - 2, t: 0, done: false };
    expect(run(near, many, WALK_S + STAY_S - 0.2, false).index).toBe(many.length - 2);
  });

  it("explains each station in plain words, and the simulation tours every step", () => {
    expect(introOf("dock")).toMatch(/safe doorway/);
    expect(introOf("warehouse")).not.toMatch(/endpoint/i);
    // The simulation's spans, last version of each.
    const byId = new Map<string, TraceSpan>();
    for (const step of traceScript()) if (step.event.type === "span") byId.set(step.event.span.id, step.event.span as TraceSpan);
    const stops = stopsOf([...byId.values()]);
    expect(stops[0]!.station).toBe("gate");
    expect(stops.at(-1)!.station).toBe("pier");
    expect(stops.map((s) => s.station)).toContain("warehouse");
    expect(stops.some((s) => s.failed)).toBe(true);
  });

  it("draws legs as arcs that lift off the deck, at different heights so crossings show", () => {
    const a = arcOf("tower", "dock", 1);
    const b = arcOf("tower", "dock", 2);
    expect(alongArc(a, 0)).toEqual(a[0]);
    expect(alongArc(a, 1)).toEqual(a[2]);
    expect(alongArc(a, 0.5)[1]).toBeGreaterThan(a[0]![1]);
    expect(alongArc(b, 0.5)[1]).not.toBeCloseTo(alongArc(a, 0.5)[1]);
  });
});
