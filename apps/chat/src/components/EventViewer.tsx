"use client";

import { useEffect, useState } from "react";
import { bus } from "@/events/bus";
import { describeEvent } from "@/events/describe";
import { ROBOT_STATES, type RobotState } from "@/experience/robot/machine";
import { forceRobot } from "@/experience/robot/use-robot";
import type { Stamped } from "@/events/types";
import { STATIONS, durationOf, stationOf, summaryOf, unfinished } from "@/trace/model";
import { useTrace } from "@/trace/use-trace";

const STATION_NAME = Object.fromEntries(STATIONS.map((s) => [s.id, s.name]));

/** Opened with ?events=1. Shows names and counts only. */
export default function EventViewer() {
  const [rows, setRows] = useState<{ id: number; e: Stamped; n: number }[]>([]);
  useEffect(() => () => forceRobot(null), []);
  useEffect(() => {
    let id = 0;
    return bus.subscribe((e) =>
      setRows((prev) => {
        const top = prev[0];
        // Text arrives in many small pieces: show one row with a total.
        if (top && e.type === "llm.token" && top.e.type === "llm.token") {
          return [{ ...top, n: top.n + 1, e: { ...e, chars: e.chars + top.e.chars } }, ...prev.slice(1)];
        }
        return [{ id: id++, e, n: 1 }, ...prev].slice(0, 60);
      }),
    );
  }, []);
  const turn = useTrace().turns.at(-1);
  return (
    <aside className="event-viewer" aria-label="Event viewer">
      {turn && (
        <section aria-label="Trace of the latest answer">
          <header><strong>Trace</strong><span>{summaryOf(turn.spans)}</span></header>
          <ol className="trace-list">
            {turn.spans.map((s) => {
              const ms = durationOf(s);
              const t = s.technical ?? {};
              const fact = t.endpoint ? `${t.endpoint} → ${t.status}` : t.collections ? `${String(t.collections)} · ${String(t.retrievers ?? "")}` : t.model ? String(t.model) : "";
              return (
                <li key={s.id} className={s.parentId ? "trace-child" : ""}>
                  <code>{STATION_NAME[stationOf(s.kind)]}</code> {s.label}{" "}
                  <span>
                    {unfinished(s, turn) ? "not finished" : s.status}
                    {ms !== undefined ? ` · ${ms} ms` : ""}
                    {s.measured === false ? " · practice data" : ""}
                    {fact ? ` · ${fact}` : ""}
                  </span>
                  {s.hits?.length ? (
                    <ul>
                      {s.hits.map((h) => (
                        <li key={h.id}>
                          {h.id} {h.score === null ? "score not measured" : h.score.toFixed(3)}
                          {h.rankBefore ? ` (was #${h.rankBefore})` : ""}
                          {turn.spans.some((x) => x.kind === "rag.select" && x.used?.includes(h.id)) ? " · used" : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </section>
      )}
      <header><strong>Live events</strong><button type="button" className="tool-btn" onClick={() => setRows([])}>Clear</button></header>
      <label>Robot <select onChange={(e) => forceRobot((e.target.value || null) as RobotState | null)}><option value="">Follow the chat</option>{ROBOT_STATES.map((s) => <option key={s}>{s}</option>)}</select></label>
      {rows.length === 0 && <p>Type or ask something to see events.</p>}
      <ol>
        {rows.map((r) => (
          <li key={r.id}>
            <code>{r.e.type}</code>{r.n > 1 && ` ×${r.n}`} <span>{describeEvent(r.e)}{r.e.simulated ? " (simulated)" : ""}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}
