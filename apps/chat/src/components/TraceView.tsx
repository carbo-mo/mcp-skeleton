"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { TraceSpan } from "@/lib/trace/types";
import { STATIONS, activeAt, atStation, children, partialWhy, stationOf, summaryOf, traceAt, type StationId } from "@/trace/model";
import { LEVELS, baysOf, factsFor, fingerprint, fmtMs, jargonFor, movement, route, stationLine, tableRows, type Level } from "@/trace/view";
import { setLevel, useLevel } from "@/trace/use-level";
import { selectStation, setReplay } from "@/trace/scene-link";
import PdfPage from "./PdfPage";
import { APP } from "@/config/app";

const STATUS_WORD = { ok: "done", error: "didn't work", cancelled: "stopped", running: "working" } as const;

/** Moves to the tool card a step belongs to, and focuses it. */
export function showCard(callId: string) {
  const el = document.getElementById(`card-${callId}`);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  el.focus({ preventScroll: true });
}

function Facts({ span, level, skip = [] }: { span: TraceSpan; level: Level; skip?: string[] }) {
  const facts = factsFor(span, level).filter(([k]) => !skip.includes(k));
  if (!facts.length) return null;
  return (
    <dl className={`tr-facts ${level === "technical" ? "tr-mono" : ""}`}>
      {facts.map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

function Step({ span, level, open, focused, skip }: { span: TraceSpan; level: Level; open?: boolean; focused?: boolean; skip?: string[] }) {
  const status = span.status === "running" && open ? "never finished" : STATUS_WORD[span.status];
  const took = span.endMs === undefined ? "" : ` · ${fmtMs(span.endMs - span.startMs)}`;
  return (
    <li className={`tr-step tr-${span.status} ${focused ? "tr-focused" : ""}`}>
      <p>
        <strong>{span.label}</strong> <span className="tr-meta">· {status}{took}{span.measured === false ? " · practice data" : ""}</span>
        {span.callId && typeof document !== "undefined" && document.getElementById(`card-${span.callId}`) ? (
          <> <button type="button" className="link" onClick={() => showCard(span.callId!)}>Show the result</button></>
        ) : null}
      </p>
      {span.plain && <p className="tr-plain">{span.plain}</p>}
      {span.error && <p className="tr-error">{span.error.plain}</p>}
      <Facts span={span} level={level} skip={skip} />
    </li>
  );
}

function Fingerprint({ text }: { text: string }) {
  return (
    <figure className="tr-print">
      <div aria-hidden className="tr-print-grid">
        {fingerprint(text).map((v, i) => <span key={i} style={{ opacity: 0.15 + v * 0.85 }} />)}
      </div>
      <figcaption>A picture made from the search words, not the real numbers. The real meaning fingerprint has many numbers and stays on the server.</figcaption>
    </figure>
  );
}

function Library({ spans, level, ended, focusCall }: { spans: TraceSpan[]; level: Level; ended: boolean; focusCall?: string }) {
  const used = new Set(spans.filter((s) => s.kind === "rag.select").flatMap((s) => s.used ?? []));
  const answered = spans.some((s) => s.kind === "rag.select");
  const searches = spans.filter((s) => s.kind === "rag.tool" || s.kind === "file.read");
  return (
    <>
      {searches.map((s) => {
        const stages = children(spans, s);
        const query = typeof s.details?.query === "string" ? s.details.query : "";
        const top = Math.max(0.0001, ...(s.hits ?? []).map((h) => h.score ?? 0));
        return (
          <section key={s.id} className={`tr-search ${focusCall === s.callId ? "tr-focused" : ""}`}>
            <ol className="tr-steps"><Step span={s} level={level} open={ended} skip={["Searched for"]} /></ol>
            {query && <p className="tr-query">Searched for <q>{query}</q></p>}
            {query && level !== "simple" && <Fingerprint text={query} />}
            {stages.length > 0 && level !== "simple" && (
              <ol className="tr-stages" aria-label="Search stages">
                {stages.map((st) => (
                  <li key={st.id} className={`tr-${st.status}`}>
                    <strong>{st.label}</strong> <span className="tr-meta">· {fmtMs(st.endMs === undefined ? undefined : st.endMs - st.startMs)}</span>
                    {level === "technical" && <Facts span={st} level={level} />}
                  </li>
                ))}
              </ol>
            )}
            {s.hits && s.hits.length > 0 && (
              <>
                <h4>{answered ? `Passages found (${[...used].filter((id) => s.hits!.some((h) => h.id === id)).length} used in the answer)` : "Passages found"}</h4>
                {level !== "simple" && <p className="tr-meta">In the 3D view these are dots round the Library: nearer the middle means a better score. The distance shows the score only, not a real place in the index.</p>}
                <ol className="tr-hits">
                  {s.hits.map((h) => {
                    const moved = movement(h.rankBefore, h.rankAfter);
                    const viewable = h.kind === "guide" && /\.pdf$/i.test(h.document) && (h.pages?.length ?? 0) > 0;
                    return (
                      <li key={h.id} className={used.has(h.id) ? "tr-used" : ""}>
                        <p>
                          <b>{h.id}</b> {h.document}{h.section ? `: ${h.section}` : ""}
                          {h.pages?.length ? <span className="tr-meta"> (page {h.pages[0]})</span> : null}
                          {answered && <span className="tr-badge">{used.has(h.id) ? "Used" : "Not used"}</span>}
                        </p>
                        {level !== "simple" && (
                          h.score === null ? <p className="tr-meta">Score not measured by this search.</p> : (
                            <p className="tr-score">
                              <span className="tr-bar" aria-hidden><span style={{ width: `${Math.max(2, (h.score / top) * 100)}%` }} /></span>
                              <span>score {h.score.toFixed(level === "technical" ? 3 : 2)}{moved ? `, ${moved} after reranking` : ""}</span>
                            </p>
                          )
                        )}
                        {viewable && <PdfPage document={h.document} page={h.pages![0]!} />}
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
          </section>
        );
      })}
      {spans.filter((s) => s.kind === "rag.select").map((s) => <ol key={s.id} className="tr-steps"><Step span={s} level={level} /></ol>)}
    </>
  );
}

function Warehouse({ spans, level, ended, focusCall }: { spans: TraceSpan[]; level: Level; ended: boolean; focusCall?: string }) {
  const tools = spans.filter((s) => s.kind === "mcp.tool" && spans.some((c) => c.parentId === s.id && c.kind === "api.endpoint"));
  if (!tools.length) return <p>No {APP.apiName} requests yet.</p>;
  return (
    <>
      {tools.map((t) => {
        const bays = baysOf(spans, t);
        return (
          <section key={t.id} className={`tr-bays ${focusCall === t.callId ? "tr-focused" : ""}`}>
            <h4>{t.label}: {bays.length} request{bays.length === 1 ? "" : "s"}{bays.some((b) => b.together) ? ", some at the same time" : ""}</h4>
            <ol>
              {bays.map((b) => {
                const s = b.span;
                const status = s.technical?.status;
                return (
                  <li key={s.id} className={`tr-bay tr-${s.status}`}>
                    <span className="tr-bay-no" aria-hidden>{b.number}</span>
                    <div>
                      <p>
                        <strong>Bay {b.number}: {s.label}</strong>{" "}
                        <span className="tr-meta">
                          · {s.status === "running" && ended ? "never finished" : STATUS_WORD[s.status]}
                          {s.endMs !== undefined ? ` · ${fmtMs(s.endMs - s.startMs)}` : ""}
                          {typeof s.details?.items === "number" ? ` · ${s.details.items} item${s.details.items === 1 ? "" : "s"}` : ""}
                          {b.together ? " · at the same time as others" : ""}
                          {s.measured === false ? " · practice data" : ""}
                        </span>
                      </p>
                      {level === "technical" && <p className="tr-mono">{String(s.technical?.endpoint ?? "")} → {String(status ?? "")}</p>}
                      {level === "details" && typeof status === "number" && <p className="tr-meta">{APP.apiName} answered {status === 200 ? "OK" : status}{typeof s.details?.retries === "number" ? `, after ${s.details.retries} retr${s.details.retries === 1 ? "y" : "ies"}` : ""}.</p>}
                      {s.error && <p className="tr-error">{s.error.plain}</p>}
                      <span className="tr-lane" aria-hidden><span style={{ left: `${b.left * 100}%`, width: `${b.width * 100}%` }} /></span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </>
  );
}

function Panel({ station, spans, level, ended, focusCall }: { station: StationId; spans: TraceSpan[]; level: Level; ended: boolean; focusCall?: string }) {
  const info = STATIONS.find((s) => s.id === station)!;
  const top = atStation(spans, station).filter((s) => !s.parentId);
  const words = jargonFor(station, level);
  return (
    <div className="tr-panel" role="region" aria-label={info.name}>
      <h3>{info.name}</h3>
      <p className="tr-about">{info.about}</p>
      {station === "library" ? <Library spans={spans} level={level} ended={ended} focusCall={focusCall} />
        : station === "warehouse" ? <Warehouse spans={spans} level={level} ended={ended} focusCall={focusCall} />
        : top.length ? <ol className="tr-steps">{top.map((s) => <Step key={s.id} span={s} level={level} open={ended} focused={focusCall !== undefined && s.callId === focusCall} />)}</ol>
        : <p>Not used for this answer.</p>}
      {words.length > 0 && (
        <details className="tr-words">
          <summary>Words used here</summary>
          <dl>{words.map(([w, d]) => <div key={w}><dt>{w}</dt><dd>{d}</dd></div>)}</dl>
        </details>
      )}
    </div>
  );
}

function Table({ spans, level }: { spans: TraceSpan[]; level: Level }) {
  return (
    <div className="table-wrap tr-table" tabIndex={0} role="region" aria-label="Every step as a table">
      <table>
        <caption className="sr-only">Every step of this answer, in order</caption>
        <thead><tr><th scope="col">Place</th><th scope="col">Step</th><th scope="col">Started</th><th scope="col">Took</th><th scope="col">Result</th>{level !== "simple" && <th scope="col">Facts</th>}</tr></thead>
        <tbody>
          {tableRows(spans, level).map((r) => (
            <tr key={r.id}>
              <td>{r.station}</td><td className={r.child ? "tr-child" : ""}>{r.step}</td><td>{r.started}</td><td>{r.took}</td><td>{r.status}</td>
              {level !== "simple" && <td className={level === "technical" ? "tr-mono" : ""}>{r.note}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SPEEDS = [1, 2, 4] as const;

/** Plays the answer again from the start, at the speed chosen. The slider moves through it by hand. */
function useReplay(end: number) {
  const [t, setT] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const last = useRef(0);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    last.current = performance.now();
    const tick = (now: number) => {
      const dt = now - last.current;
      last.current = now;
      let done = false;
      setT((prev) => {
        const next = (prev ?? 0) + dt * speed;
        if (next >= end) done = true;
        return Math.min(end, next);
      });
      if (done) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, end]);
  return {
    t, playing, speed, setSpeed,
    play: () => { setT((p) => (p === null || p >= end ? 0 : p)); setPlaying(true); },
    pause: () => setPlaying(false),
    seek: (v: number) => { setPlaying(false); setT(v); },
    stop: () => { setPlaying(false); setT(null); },
  };
}

/**
 * The trace of one answer without 3D: the stations it went through, what happened at each, at the level chosen.
 * Everything shown in the 3D world is here as text, so nothing depends on motion, color or WebGL.
 */
export default function TraceView({ spans, ended, live = false, simulated = false, focusCall, initial, ask }: { spans: TraceSpan[]; ended: boolean; live?: boolean; simulated?: boolean; focusCall?: string; initial?: StationId; ask?: { station: StationId; n: number } | null }) {
  const level = useLevel();
  const [station, setStation] = useState<StationId | null>(initial ?? null);
  const [asTable, setAsTable] = useState(false);
  const end = Math.max(1, ...spans.map((s) => s.endMs ?? s.startMs));
  const replay = useReplay(end);
  const shown = useMemo(() => (replay.t === null ? spans : traceAt(spans, replay.t)), [spans, replay.t]);
  const now = activeAt(shown);
  const here = now ? stationOf(now.kind) : null;
  const went = route(spans);
  useEffect(() => { if (initial) setStation(initial); }, [initial, focusCall]);
  // A station clicked in 3D opens here too.
  useEffect(() => { if (ask) setStation(ask.station); }, [ask?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // The 3D world follows this view: the camera goes to the station picked, the robot follows the replay.
  useEffect(() => { selectStation(station); }, [station]);
  useEffect(() => () => selectStation(null), []);
  const turnId = spans[0]?.turnId;
  useEffect(() => { setReplay(replay.t === null || !turnId ? null : { turnId, t: replay.t }); }, [replay.t, turnId]);
  useEffect(() => () => setReplay(null), []);

  return (
    <div className="tr">
      {simulated && <p className="tr-sim"><strong>Simulation.</strong> Made-up steps, data and timings: nothing here came from {APP.apiName} or the documents.</p>}
      <div className="tr-bar-top">
        <fieldset className="tr-levels">
          <legend className="sr-only">How much detail</legend>
          {LEVELS.map((l) => (
            <label key={l.id} className={level === l.id ? "on" : ""}>
              <input type="radio" name={`tr-level-${spans[0]?.turnId ?? "x"}`} checked={level === l.id} onChange={() => setLevel(l.id)} /> {l.name}
            </label>
          ))}
        </fieldset>
        <button type="button" className="tool-btn" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>Table</button>
      </div>

      {!live && ended && spans.length > 1 && (
        <div className="tr-replay">
          {replay.playing ? (
            <button type="button" className="tool-btn" onClick={replay.pause}>Pause</button>
          ) : (
            <button type="button" className="tool-btn" onClick={replay.play}>{replay.t === null ? "Replay" : "Play"}</button>
          )}
          <label>
            <span className="sr-only">Replay speed</span>
            <select value={replay.speed} onChange={(e) => replay.setSpeed(Number(e.target.value) as 1 | 2 | 4)}>
              {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
            </select>
          </label>
          <input
            type="range" min={0} max={end} step={Math.max(10, Math.round(end / 200))} value={replay.t ?? end}
            aria-label="Moment in the answer" aria-valuetext={`${fmtMs(replay.t ?? end)} of ${fmtMs(end)}${now ? `: ${now.label}` : ""}`}
            onChange={(e) => replay.seek(Number(e.target.value))}
          />
          <span className="tr-meta" aria-hidden>{fmtMs(replay.t ?? end)} / {fmtMs(end)}</span>
          {replay.t !== null && <button type="button" className="link" onClick={replay.stop}>Show the end</button>}
        </div>
      )}

      <ol className="tr-strip" aria-label="Places this answer went through">
        {STATIONS.map((st) => {
          const used = went.includes(st.id);
          const reached = atStation(shown, st.id).length > 0;
          const failed = atStation(shown, st.id).some((s) => s.status === "error");
          const active = here === st.id && (replay.t !== null || !ended);
          return (
            <li key={st.id}>
              <button
                type="button" aria-pressed={station === st.id} disabled={!used}
                className={`tr-st ${reached ? "tr-st-used" : ""} ${active ? "tr-st-now" : ""} ${failed ? "tr-st-error" : ""}`}
                onClick={() => setStation(station === st.id ? null : st.id)}
              >
                <span className="tr-st-name">{st.name}</span>
                <span className="tr-st-line">{active ? "Here now" : used ? (reached ? stationLine(shown, st.id) : "Not yet") : "Not used"}{failed ? " ⚠" : ""}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {asTable ? <Table spans={shown} level={level} /> : station && <Panel station={station} spans={shown} level={level} ended={ended && replay.t === null} focusCall={focusCall} />}
      {partialWhy(spans, ended) && <p className="tr-partial">Partial trace. {partialWhy(spans, ended)}</p>}
      {!live && <p className="tr-meta tr-sum">{summaryOf(spans)}. Times are measured by the app; {APP.apiName} times by the MCP server.</p>}
    </div>
  );
}
