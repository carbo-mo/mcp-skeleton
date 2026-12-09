import { describe, expect, it } from "vitest";
import { buildChart, type ChartRequest } from "../src/lib/charts";
import { withCharts } from "../src/lib/chart-tool";
import { csvCell, toCsv } from "../src/lib/format";
import { settleMarkdown } from "../src/lib/markdown";
import type { ToolHost } from "../src/lib/mcp";

const ev = (data: unknown, name = "pay") => ({ name, status: "done" as const, data });
const req = (o: Partial<ChartRequest> = {}): ChartRequest => ({ title: "T", source: "pay", list: "items", label_field: "who", measure: "sum", value_field: "amt", ...o });
const rows = [
  { who: "A", amt: 10, currency: "ZAR" },
  { who: "B", amt: 30, currency: "ZAR" },
  { who: "A", amt: 5, currency: "ZAR" },
];

describe("buildChart", () => {
  it("adds up values from the result and keeps the currency", () => {
    const c = buildChart(req(), [ev({ items: rows, has_more: true })]);
    expect(c.points).toEqual([{ label: "B", value: 30 }, { label: "A", value: 15 }]);
    expect(c.unit).toBe("ZAR");
    expect(c.notes[0]).toMatch(/first 3 rows/);
  });
  it("counts rows and finds nested lists", () => {
    const c = buildChart(req({ list: "entities.0.urgent_payments", measure: "count" }), [ev({ entities: [{ urgent_payments: rows }] })]);
    expect(c.points[0]).toEqual({ label: "A", value: 2 });
  });
  it.each([
    ["unknown source", req({ source: "x" }), rows],
    ["unknown list", req({ list: "nope" }), rows],
    ["unknown field", req({ label_field: "__proto__" }), rows],
    ["missing value field", req({ value_field: undefined }), rows],
    ["mixed currencies", req(), [...rows, { who: "C", amt: 1, currency: "USD" }]],
    ["a missing currency", req(), [...rows, { who: "C", amt: 1 }]],
    ["no numbers", req(), [{ who: "A", amt: "10", currency: "ZAR" }]],
    ["repeated labels for value", req({ measure: "value" }), rows],
    ["a line without dates", req({ kind: "line" }), rows],
  ])("refuses %s", (_n, r, items) => {
    expect(() => buildChart(r, [ev({ items })])).toThrow();
  });
  it("ignores failed results and folds extra bars into Other", () => {
    expect(() => buildChart(req(), [{ name: "pay", status: "error", data: { items: rows } }])).toThrow();
    const many = Array.from({ length: 20 }, (_, i) => ({ who: `N${i}`, amt: i + 1, currency: "ZAR" }));
    const c = buildChart(req(), [ev({ items: many })]);
    expect(c.points).toHaveLength(12);
    expect(c.points.at(-1)!.label).toBe("Other (9)");
    expect(c.points.reduce((s, p) => s + p.value, 0)).toBe(210);
  });
});

describe("withCharts", () => {
  const host = (): ToolHost => ({ tools: [], close: async () => {}, call: async () => ({ ok: true, data: { items: rows }, text: "{}" }) });
  it("uses results from this turn and earlier ones, and refuses bad input", async () => {
    const h = withCharts(host(), []);
    expect(h.tools.map((t) => t.name)).toContain("show_chart");
    expect((await h.call("show_chart", { ...req() })).ok).toBe(false);
    await h.call("pay", {});
    expect((await h.call("show_chart", { ...req() })).ok).toBe(true);
    expect((await h.call("show_chart", { title: "x", points: [1] })).ok).toBe(false);
    const old = withCharts(host(), [{ id: "1", args: {}, ...ev({ items: rows }) }]);
    expect((await old.call("show_chart", { ...req() })).ok).toBe(true);
  });
});

describe("settleMarkdown", () => {
  it("hides half-written tables and marks only while streaming", () => {
    expect(settleMarkdown("Hi\n| a | b |\n|--", true)).toBe("Hi");
    expect(settleMarkdown("Hi\n| a |\n|---|\n| 1 |\n| 2", true)).toBe("Hi\n| a |\n|---|\n| 1 |");
    expect(settleMarkdown("Total is **ZAR 5", true)).toBe("Total is ");
    expect(settleMarkdown("Total is **ZAR 5**", true)).toBe("Total is **ZAR 5**");
    expect(settleMarkdown("Total is **ZAR 5", false)).toBe("Total is **ZAR 5");
  });
});

describe("CSV", () => {
  it("quotes text and disarms formulas but keeps numbers", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell("-5.2")).toBe("-5.2");
    expect(toCsv(["a"], [['x,"y"']])).toBe('a\r\n"x,""y"""');
  });
});
