import type { ToolEvent } from "./types";

/** A chart the interface can draw. Values always come from tool results, never from the model. */
export interface ChartSpec {
  title: string;
  kind: "bar" | "line";
  /** Currency code or plain unit; empty for counts. */
  unit: string;
  points: { label: string; value: number }[];
  /** Plain facts about the data, e.g. that only part of it was loaded. */
  notes: string[];
}

export interface ChartRequest {
  title: string;
  source: string;
  list: string;
  label_field: string;
  measure: "count" | "sum" | "value";
  value_field?: string;
  kind?: "bar" | "line";
}

export class ChartError extends Error {}

const MAX_BARS = 12;
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Row, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/** Every list of records inside a result, by dotted path, e.g. "posts" or "users.0.posts". */
export function findLists(data: unknown, path = "", depth = 0): { path: string; rows: Row[] }[] {
  if (depth > 4) return [];
  if (Array.isArray(data)) {
    const rows = data.filter(isRow);
    const here = path && rows.length ? [{ path, rows }] : [];
    return [...here, ...data.slice(0, 10).flatMap((v, i) => findLists(v, path ? `${path}.${i}` : String(i), depth + 1))];
  }
  if (!isRow(data)) return [];
  return Object.entries(data).flatMap(([k, v]) => findLists(v, path ? `${path}.${k}` : k, depth + 1));
}

function labelOf(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim()) return (/^\d{4}-\d{2}-\d{2}T/.test(v) ? v.slice(0, 10) : v.trim()).slice(0, 60);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

export function buildChart(req: ChartRequest, events: readonly Pick<ToolEvent, "name" | "status" | "data">[]): ChartSpec {
  const ev = [...events].reverse().find((e) => e.name === req.source && e.status === "done" && isRow(e.data));
  if (!ev) throw new ChartError(`There is no result from ${req.source} in this conversation. Call it first.`);
  const data = ev.data as Row;
  const lists = findLists(data);
  const found = lists.find((l) => l.path === req.list);
  if (!found) throw new ChartError(`That result has no list "${req.list}". Lists: ${lists.map((l) => l.path).join(", ") || "none"}.`);
  const rows = found.rows;
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const needField = (f: string) => {
    if (!fields.includes(f)) throw new ChartError(`No field "${f}". Fields: ${fields.join(", ")}.`);
  };
  needField(req.label_field);

  let unit = "";
  if (req.measure !== "count") {
    if (!req.value_field) throw new ChartError("value_field is required for sum and value.");
    needField(req.value_field);
    const currencies = new Set(rows.map((r) => own(r, "currency") ?? own(r, "currency_code")).filter((c) => typeof c === "string" && c));
    const missing = rows.some((r) => !(own(r, "currency") ?? own(r, "currency_code")));
    if (currencies.size > 1) throw new ChartError(`The rows use several currencies (${[...currencies].join(", ")}), so they cannot be in one chart.`);
    if (currencies.size === 1 && missing) throw new ChartError("Some rows have no currency, so their amounts cannot be added up.");
    unit = currencies.size === 1 ? String([...currencies][0]) : "";
  }

  const points = new Map<string, number>();
  let skipped = 0;
  for (const r of rows) {
    const label = labelOf(own(r, req.label_field)) ?? "Not recorded";
    if (req.measure === "count") {
      points.set(label, (points.get(label) ?? 0) + 1);
      continue;
    }
    const v = own(r, req.value_field!);
    if (typeof v !== "number" || !Number.isFinite(v)) {
      skipped++;
      continue;
    }
    if (req.measure === "value" && points.has(label)) throw new ChartError(`"${label}" appears more than once. Use sum instead.`);
    points.set(label, (points.get(label) ?? 0) + v);
  }
  if (!points.size) throw new ChartError("There is nothing to draw: no usable values.");

  const all = [...points].map(([label, value]) => ({ label, value }));
  const dated = all.every((p) => /^\d{4}-\d{2}(-\d{2})?$/.test(p.label));
  if (req.kind === "line" && !dated) throw new ChartError("A line chart needs dates as labels. Use a bar chart.");
  const notes: string[] = [];
  const partial = own(data, "has_more") === true || Object.entries(data).some(([k, v]) => k.endsWith("_truncated") && v === true);
  if (partial) notes.push(`Based on the first ${rows.length} rows. There are more in the source system.`);
  if (skipped) notes.push(`${skipped} row${skipped === 1 ? " has" : "s have"} no value and ${skipped === 1 ? "is" : "are"} not shown.`);

  let out: ChartSpec["points"];
  if (dated) {
    out = all.sort((a, b) => a.label.localeCompare(b.label));
    if (req.kind !== "line" && out.length > MAX_BARS) throw new ChartError("Too many dates for bars. Use a line chart.");
  } else {
    out = all.sort((a, b) => b.value - a.value);
    if (out.length > MAX_BARS) {
      const rest = out.slice(MAX_BARS - 1);
      out = [...out.slice(0, MAX_BARS - 1), { label: `Other (${rest.length})`, value: rest.reduce((s, p) => s + p.value, 0) }];
    }
  }
  return { title: req.title.trim().slice(0, 80) || "Chart", kind: req.kind === "line" && out.length > 2 ? "line" : "bar", unit, points: out, notes };
}
