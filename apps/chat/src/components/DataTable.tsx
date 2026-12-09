"use client";

import { Fragment, isValidElement, useState, type ReactNode } from "react";
import { toCsv } from "@/lib/format";
import CopyButton from "./CopyButton";

/** Visible text of a cell, for sorting and copying. */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

export interface Column { label: string; num?: boolean }
/** `sort` is the real value behind a cell; without it the visible text is used. */
export interface Cell { view: ReactNode; sort?: string | number | null }

const keyOf = (c: Cell | undefined): string | number | null => {
  if (!c) return null;
  if (c.sort !== undefined) return c.sort;
  const t = textOf(c.view).trim();
  if (!t || t === "—") return null;
  const n = Number(t.replace(/[\s,  ]/g, ""));
  return Number.isFinite(n) ? n : t;
};

export default function DataTable({ columns, rows, foot }: { columns: Column[]; rows: Cell[][]; foot?: ReactNode }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const shown = sort
    ? [...rows].sort((a, b) => {
        const x = keyOf(a[sort.col]);
        const y = keyOf(b[sort.col]);
        // Empty cells always go last.
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
      })
    : rows;
  return (
    <div className="data-table">
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Table">
        <table>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={i} className={c.num ? "num" : ""} aria-sort={sort?.col === i ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                  <button type="button" className="sort" onClick={() => setSort((s) => (s?.col !== i ? { col: i, dir: 1 } : s.dir === 1 ? { col: i, dir: -1 } : null))}>
                    {c.label}
                    <span className="sort-mark" aria-hidden>{sort?.col === i ? (sort.dir === 1 ? "▲" : "▼") : ""}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j} className={columns[j]?.num ? "num" : ""}><Fragment>{c.view}</Fragment></td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-foot">
        <span>{foot}</span>
        <CopyButton label="Copy as CSV" text={() => toCsv(columns.map((c) => c.label), shown.map((r) => r.map((c) => textOf(c.view).replace(/^—$/, ""))))} />
      </div>
    </div>
  );
}
