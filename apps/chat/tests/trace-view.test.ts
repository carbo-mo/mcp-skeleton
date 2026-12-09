import { describe, expect, it } from "vitest";
import type { TraceSpan } from "../src/lib/trace/types";
import { baysOf, factsFor, fingerprint, fmtMs, levelOf, movement, route, stationLine, tableRows } from "../src/trace/view";

const span = (id: string, kind: TraceSpan["kind"], startMs: number, endMs: number | undefined, extra: Partial<TraceSpan> = {}): TraceSpan => ({
  id, turnId: "t", kind, label: id, startMs, endMs, status: endMs === undefined ? "running" : "ok", ...extra,
});

const tool = span("tool", "mcp.tool", 100, 1100, { details: { user_id: 7 }, technical: { tool: "get_user" } });
const spans = [
  span("q", "question", 0, 0),
  span("llm", "llm", 10, 90),
  tool,
  span("b1", "api.endpoint", 100, 400, { parentId: "tool", technical: { endpoint: "GET /a/{b}", status: 200 } }),
  span("b2", "api.endpoint", 400, 900, { parentId: "tool" }),
  span("b3", "api.endpoint", 400, 1100, { parentId: "tool", status: "error" }),
  span("ans", "answer", 1200, 1500),
];

describe("trace view", () => {
  it("shows more at each level, and nothing extra at Simple", () => {
    expect(factsFor(tool, "simple")).toEqual([]);
    expect(factsFor(tool, "details")).toEqual([["User id", "7"]]);
    expect(factsFor(tool, "technical")).toEqual([["User id", "7"], ["tool", "get_user"], ["duration_ms", "1000"]]);
    expect(levelOf("technical")).toBe("technical");
    expect(levelOf("<script>")).toBe("simple");
  });

  it("numbers the bays, places them on the lookup's timeline and finds requests that ran together", () => {
    const bays = baysOf(spans, tool);
    expect(bays.map((b) => [b.number, b.left, b.width, b.together])).toEqual([[1, 0, 0.3, 0], [2, 0.3, 0.5, 1], [3, 0.3, 0.7, 1]]);
  });

  it("describes each station in words, including failures", () => {
    expect(stationLine(spans, "warehouse")).toBe("3 requests, 1 didn't work");
    expect(stationLine(spans, "dock")).toBe("1 lookup");
    expect(stationLine(spans, "library")).toBe("Not used for this answer");
    expect(route(spans)).toEqual(["gate", "tower", "dock", "warehouse", "pier"]);
  });

  it("formats times, rerank movement and the table", () => {
    expect([fmtMs(840), fmtMs(4120), fmtMs(12_400), fmtMs(undefined)]).toEqual(["840 ms", "4.1 s", "12 s", "still running"]);
    expect([movement(23, 1), movement(1, 4), movement(2, 2), movement(undefined, 1)]).toEqual(["up from #23", "down from #1", "", ""]);
    const rows = tableRows(spans, "simple");
    expect(rows[5]).toMatchObject({ station: "Example API Warehouse", status: "Didn't work", took: "700 ms", child: true, note: "" });
  });

  it("draws the same picture for the same words, and it is not the embedding", () => {
    expect(fingerprint("CPC home use")).toEqual(fingerprint("cpc HOME use"));
    expect(fingerprint("CPC home use")).not.toEqual(fingerprint("bonded warehouse"));
    expect(fingerprint("x")).toHaveLength(24);
    expect(fingerprint("x").every((v) => v >= 0 && v < 1)).toBe(true);
  });
});
