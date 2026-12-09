"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ChartSpec } from "@/lib/charts";
import { SHOW_CHART } from "@/lib/chart-names";
import { DASH, fmtDate, fmtNum, txt } from "@/lib/format";
import { applyToolFor, needsPerson } from "@/lib/prepared";
import { CARDS, TOOL_LABELS } from "@/config/app";
import Chart from "./charts/Chart";
import DataTable from "./DataTable";
import Folded from "./Folded";
import ConfirmRequest, { SentResult, type PreparedRequest } from "./ConfirmRequest";
import ConfirmUpdate, { type PreparedUpdate } from "./ConfirmUpdate";
import type { ToolEvent } from "@/lib/types";
import PdfPage from "./PdfPage";
import { SHOW_PLAN } from "@/lib/plan";
import { OPEN_SOURCE } from "@/lib/citations";
import { REPLY_TOOLS } from "@/lib/replies";

/** Tools the chat draws elsewhere (plan list, buttons, citations) or that only feed the model. */
const NO_CARD = new Set([SHOW_PLAN, OPEN_SOURCE, "read_attachment", "list_api_requests", ...REPLY_TOOLS]);

type Row = Record<string, unknown>;
const isObj = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const isScalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
const human = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
/** Paging fields are shown in the table foot, not as fields. */
const PAGING = new Set(["page", "page_size", "total", "has_more", "skip", "top_n"]);

/* ---------- activity labels ---------- */

function describeArgs(args: Record<string, unknown>): string {
  if (typeof args.query === "string") return `“${args.query}”`;
  if (typeof args.request_id === "string") return args.request_id;
  const parts = Object.entries(args)
    .filter(([k, v]) => isScalar(v) && v !== null && v !== "" && k !== "page_size")
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${String(v)}`);
  return parts.length ? `(${parts.join(", ")})` : "";
}

export function activityLabel(ev: ToolEvent): string {
  const [running, done] = TOOL_LABELS[ev.name] ?? [`Running ${ev.name}`, `Ran ${ev.name}`];
  return `${ev.status === "running" ? running : done} ${describeArgs(ev.args)}`.trim();
}

/* ---------- generic result card ---------- */

/** True while a fresh answer is arriving; saved chats do not replay animations. */
export const LiveContext = createContext(false);

function LiveChart(props: { spec: ChartSpec }) {
  return <Chart {...props} animate={useContext(LiveContext)} />;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return DASH;
  if (typeof v === "number") return fmtNum(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string") return ISO_DATE.test(v) ? fmtDate(v) : v;
  if (Array.isArray(v) && v.every(isScalar)) return v.map(show).join(", ") || DASH;
  return JSON.stringify(v);
}

function ListTable({ rows, foot }: { rows: Row[]; foot?: string }) {
  if (!rows.length) return <p className="muted">Nothing found.</p>;
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].slice(0, 10);
  return (
    <DataTable
      columns={keys.map((k) => ({ label: human(k), num: rows.some((r) => typeof r[k] === "number") }))}
      rows={rows.map((r) => keys.map((k) => ({ view: show(r[k]), sort: typeof r[k] === "number" || typeof r[k] === "string" ? (r[k] as string | number) : null })))}
      foot={foot}
    />
  );
}

function pageFoot(d: Row, shown: number): string | undefined {
  if (typeof d.page !== "number" && typeof d.has_more !== "boolean") return undefined;
  const total = typeof d.total === "number" ? ` of ${d.total}` : "";
  return `${shown} shown${total}${typeof d.page === "number" ? ` · page ${d.page}` : ""}${d.has_more ? " · more available" : ""}`;
}

/**
 * Draws any structured result: plain values as a field grid, lists of records as sortable tables,
 * nested records folded. Add a custom card in config/app.ts (CARDS) when a tool needs a better picture.
 */
export function GenericCard({ d }: { d: Row }): ReactNode {
  const entries = Object.entries(d).filter(([k]) => !PAGING.has(k));
  const fields = entries.filter(([, v]) => isScalar(v) || (Array.isArray(v) && v.every(isScalar)));
  const lists = entries.filter((e): e is [string, unknown[]] => Array.isArray(e[1]) && e[1].length > 0 && e[1].some(isObj));
  const nested = entries.filter((e): e is [string, Row] => isObj(e[1]));
  if (!fields.length && !lists.length && !nested.length) return null;
  return (
    <div className="card">
      {fields.length > 0 && (
        <dl className="fields">
          {fields.map(([k, v]) => <div key={k} className="field"><dt>{human(k)}</dt><dd>{show(v)}</dd></div>)}
        </dl>
      )}
      {lists.map(([k, rows]) => (
        <section key={k}>
          {lists.length > 1 || fields.length ? <h3 className="small muted">{human(k)}</h3> : null}
          <ListTable rows={rows.filter(isObj)} foot={pageFoot(d, rows.length)} />
        </section>
      ))}
      {nested.map(([k, v]) => <Folded key={k} label={human(k)}><GenericCard d={v} /></Folded>)}
    </div>
  );
}

/* ---------- dispatcher ---------- */

export function ToolResult({ ev, onAsk, cited }: { ev: ToolEvent; onAsk?: (q: string) => void; cited?: string[] }) {
  if (ev.status !== "done" || !isObj(ev.data) || NO_CARD.has(ev.name)) return null;
  const d = ev.data;
  const Custom = CARDS[ev.name];
  if (Custom) return <Custom data={d} onAsk={onAsk} />;
  if (ev.name === "prepare_api_request") return typeof d.change_id === "string" && Array.isArray(d.query) ? <ConfirmRequest d={d as unknown as PreparedRequest} /> : null;
  if (needsPerson(ev.name)) {
    return typeof d.change_id === "string" && Array.isArray(d.changes) ? <ConfirmUpdate d={d as unknown as PreparedUpdate} applyTool={applyToolFor(ev.name)} /> : null;
  }
  switch (ev.name) {
    case "send_api_get":
      return typeof d.response === "string" ? <div className="card"><p className="request-line"><code>{txt(d.request_id)}</code></p><SentResult d={d as unknown as Parameters<typeof SentResult>[0]["d"]} /></div> : null;
    case SHOW_CHART:
      return Array.isArray(d.points) && Array.isArray(d.notes) ? <LiveChart spec={d as unknown as ChartSpec} /> : null;
    case "search_docs":
      return Array.isArray(d.sources) && d.sources.length > 0 ? (
        <details className="sources">
          <summary>Documents searched</summary>
          {d.sources.every((s: Row) => typeof s.id === "string") ? (
            <ul>{d.sources.map((s: Row) => {
              const used = cited?.includes(txt(s.id));
              const pages = Array.isArray(s.pages) ? (s.pages as unknown[]).filter((p): p is number => typeof p === "number") : [];
              const where = pages.length ? `page ${pages[0]}${pages.length > 1 ? `–${pages[pages.length - 1]}` : ""}` : "";
              const viewable = s.kind === "guide" && /\.pdf$/i.test(txt(s.document)) && pages.length > 0;
              return (
                <li key={txt(s.id)} id={`source-${txt(s.id)}`} tabIndex={-1} className={used ? "source-used" : ""}>
                  <b>{txt(s.id)}</b> {txt(s.document)}{txt(s.section) ? `: ${txt(s.section)}` : ""}
                  {where && !/^Page \d+$/.test(txt(s.section)) ? <span className="source-page"> ({where})</span> : null}
                  {used ? " (used in the answer)" : ""}
                  {viewable ? <PdfPage document={txt(s.document)} page={pages[0]!} /> : null}
                </li>
              );
            })}</ul>
          ) : (
            <ul>{[...new Set(d.sources.map((s: Row) => `${txt(s.document)}: ${txt(s.section)}`))].map((s) => <li key={s}>{s}</li>)}</ul>
          )}
        </details>
      ) : null;
    default:
      // A plain call, so an empty result draws nothing at all.
      return GenericCard({ d });
  }
}
