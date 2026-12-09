"use client";

import { useState } from "react";
import type { ChartSpec } from "@/lib/charts";
import { fmtDate, fmtMoney, fmtNum, fmtShort } from "@/lib/format";
import DataTable from "../DataTable";

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const show = (s: string) => (isDate(s) ? fmtDate(s, false) : s);

/** `flagged` labels are drawn in the warning color and named in words. */
export default function Chart({ spec, flagged = [], flagWord = "overdue", animate = false }: { spec: ChartSpec; flagged?: string[]; flagWord?: string; animate?: boolean }) {
  const [table, setTable] = useState(false);
  const value = (v: number) => (spec.unit ? fmtMoney(v, spec.unit) : fmtNum(v));
  const isFlagged = (l: string) => flagged.includes(l);
  return (
    <figure className={`chart ${animate ? "chart-animate" : ""}`}>
      <figcaption>
        <span>{spec.title}</span>
        <button type="button" className="tool-btn" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? "Show as chart" : "Show as table"}
        </button>
      </figcaption>
      {table ? (
        <DataTable
          columns={[{ label: "Name" }, { label: spec.unit ? `Amount (${spec.unit})` : "Number", num: true }]}
          rows={spec.points.map((p) => [{ view: `${show(p.label)}${isFlagged(p.label) ? `, ${flagWord}` : ""}`, sort: p.label }, { view: value(p.value), sort: p.value }])}
        />
      ) : spec.kind === "line" ? (
        <Line spec={spec} value={value} />
      ) : (
        <Bars spec={spec} value={value} isFlagged={isFlagged} flagWord={flagWord} />
      )}
      {spec.notes.map((n) => <p key={n} className="chart-note">{n}</p>)}
    </figure>
  );
}

function Bars({ spec, value, isFlagged, flagWord }: { spec: ChartSpec; value: (v: number) => string; isFlagged: (l: string) => boolean; flagWord: string }) {
  const max = Math.max(...spec.points.map((p) => p.value), 0);
  const min = Math.min(...spec.points.map((p) => p.value), 0);
  const span = max - min || 1;
  const zero = (-min / span) * 100;
  return (
    <ul className="bars">
      {spec.points.map((p) => (
        <li key={p.label} className={isFlagged(p.label) ? "bar-flag" : ""} tabIndex={0} title={`${show(p.label)}: ${value(p.value)}`}>
          <span className="bar-label">
            {show(p.label)}
            {isFlagged(p.label) && <em> ! {flagWord}</em>}
          </span>
          <span className="bar-track" aria-hidden>
            <span className="bar-fill" style={{ left: `${p.value >= 0 ? zero : zero - (Math.abs(p.value) / span) * 100}%`, width: `${(Math.abs(p.value) / span) * 100}%` }} />
          </span>
          <span className="bar-value">{value(p.value)}</span>
        </li>
      ))}
    </ul>
  );
}

function Line({ spec, value }: { spec: ChartSpec; value: (v: number) => string }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 640, H = 220, L = 52, R = 14, T = 14, B = 28;
  // Both day and month labels parse as UTC, so spacing follows real time.
  const times = spec.points.map((p) => Date.parse(p.label));
  const t0 = times[0]!, t1 = times[times.length - 1]!;
  const max = Math.max(...spec.points.map((p) => p.value), 0), min = Math.min(...spec.points.map((p) => p.value), 0);
  const x = (i: number) => L + ((times[i]! - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - min) / (max - min || 1)) * (H - T - B);
  const pts = spec.points.map((p, i) => `${x(i)},${y(p.value)}`);
  const nearest = (clientX: number, box: DOMRect) => {
    const px = ((clientX - box.left) / box.width) * W;
    return spec.points.reduce((best, _p, i) => (Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best), 0);
  };
  const p = at === null ? null : spec.points[at]!;
  return (
    <div className="line-wrap">
      <svg
        viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0}
        aria-label={`${spec.title}. ${spec.points.map((q) => `${show(q.label)}: ${value(q.value)}`).join("; ")}`}
        onPointerMove={(e) => setAt(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const step = e.key === "ArrowRight" ? 1 : -1;
            setAt((i) => Math.min(spec.points.length - 1, Math.max(0, i === null ? 0 : i + step)));
          }
        }}
      >
        {[min, (min + max) / 2, max].map((v, i) => (
          <g key={i}>
            <line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
            <text className="tick" x={L - 8} y={y(v) + 4} textAnchor="end">{fmtShort(v)}</text>
          </g>
        ))}
        <polyline className="line" points={pts.join(" ")} />
        {at !== null && p && (
          <>
            <line className="cross" x1={x(at)} x2={x(at)} y1={T} y2={H - B} />
            <circle className="dot" cx={x(at)} cy={y(p.value)} r={5} />
          </>
        )}
        <text className="tick" x={L} y={H - 8}>{show(spec.points[0]!.label)}</text>
        <text className="tick" x={W - R} y={H - 8} textAnchor="end">{show(spec.points[spec.points.length - 1]!.label)}</text>
      </svg>
      <p className="line-read" aria-live="polite">{p ? `${show(p.label)}: ${value(p.value)}` : "Point at the line, or use the arrow keys, to see values."}</p>
    </div>
  );
}
