"use client";

import { useEffect, useState } from "react";
import { flowOf, type Call } from "@/experience/work/work";
import { useWork } from "@/experience/work/use-work";
import { activityLabel } from "./ToolCard";
import TraceView from "./TraceView";
import { activeAt, stationOf, summaryOf } from "@/trace/model";
import { stationName } from "@/trace/view";
import { useTrace } from "@/trace/use-trace";
import { useSceneLink } from "@/trace/scene-link";
import { APP } from "@/config/app";

type Node = "chat" | "ai" | "docs" | "mcp" | "api";
const NODES: { id: Node; label: string; x: number; y: number }[] = [
  { id: "chat", label: "Chat", x: 4, y: 40 }, { id: "ai", label: "AI", x: 72, y: 40 }, { id: "docs", label: "Documents", x: 140, y: 6 },
  { id: "mcp", label: "MCP", x: 140, y: 74 }, { id: "api", label: "API", x: 222, y: 74 },
];
const WIDTH: Record<Node, number> = { chat: 52, ai: 46, docs: 84, mcp: 56, api: 66 };
const ABOUT: Record<Node, string> = {
  chat: "Your question and the answer on this page.",
  ai: "The Azure AI model decides which lookups to make and writes the answer.",
  docs: "Searches of the documents.",
  mcp: `The service that passes lookups to ${APP.apiName} and removes private fields.`,
  api: `${APP.apiName}, the system that holds the records. These are the same lookups the MCP service made.`,
};
const label = (c: Call) => c.kind === "docs" ? (c.status === "running" ? "Searching the documents" : "Searched the documents") : activityLabel({ id: c.id, name: c.tool, args: (c.request as Record<string, unknown> | undefined) ?? {}, status: c.status });
const raw = (v: unknown) => {
  const s = JSON.stringify(v, null, 2) ?? "";
  return s.length > 6000 ? `${s.slice(0, 6000)}\n… cut short` : s;
};

/** Where the work is right now. The same facts are in the text, so nothing depends on color or motion. */
export default function WorkPanel() {
  const work = useWork();
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<Node | null>(null);
  const turn = useTrace().turns.at(-1);
  if (!work.requestId) return null;
  if (turn) return <LiveTrace spans={turn.spans} ended={turn.ended} running={work.running} simulated={work.simulated} expanded={expanded} setExpanded={setExpanded} />;
  const flow = flowOf(work);
  const on: Record<Node, boolean> = { chat: work.running, ai: work.running, docs: flow.docs, mcp: flow.api, api: flow.api };
  const touched: Record<Node, boolean> = { chat: true, ai: true, docs: work.calls.some((c) => c.kind === "docs"), mcp: work.calls.some((c) => c.kind === "api"), api: work.calls.some((c) => c.kind === "api") };
  const line = (d: string, live: boolean, used: boolean) => <path d={d} className={`wire ${live ? "wire-live" : used ? "wire-used" : ""}`} />;
  const calls = open === "docs" ? work.calls.filter((c) => c.kind === "docs") : open === "mcp" || open === "api" ? work.calls.filter((c) => c.kind === "api") : [];
  const busy = work.calls.filter((c) => c.status === "running").at(-1);
  return (
    <section className={`work ${expanded ? "work-open" : ""}`} aria-label="How this answer is made">
      <div className="work-map">
        <svg viewBox="0 0 292 108" aria-hidden>
          {line("M56 54H72", flow.ai, true)}
          {line("M118 46C130 40 128 20 140 20", flow.docs, touched.docs)}
          {line("M118 62C130 68 128 88 140 88", flow.api, touched.mcp)}
          {line("M196 88H222", flow.api, touched.api)}
        </svg>
        {NODES.map((n) => (
          <button
            key={n.id} type="button" aria-expanded={open === n.id} className={`${on[n.id] ? "node-on" : touched[n.id] ? "node-used" : ""}`}
            style={{ left: `${(n.x / 292) * 100}%`, top: n.y, width: `${(WIDTH[n.id] / 292) * 100}%` }} onClick={() => setOpen(open === n.id ? null : n.id)}
          >{n.label}</button>
        ))}
      </div>
      <p className="work-now">
        {work.simulated && <strong>Simulation. </strong>}
        {busy ? label(busy) : work.running ? "The AI is working" : `Finished with ${work.calls.length} lookup${work.calls.length === 1 ? "" : "s"}`}
        {" "}<button type="button" className="work-toggle" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); setOpen(null); }}>{expanded ? "Hide steps" : "Show how"}</button>
      </p>
      {open && (
        <div className="work-drawer">
          <p>{ABOUT[open]}</p>
          {open !== "chat" && open !== "ai" && calls.length === 0 && <p>Not used for this answer.</p>}
          {calls.map((c) => c.kind === "docs" ? <p key={c.id}>{label(c)}{c.status === "error" ? " (didn't work)" : ""}</p> : (
            <details key={c.id}>
              <summary>{label(c)}{c.status === "error" ? " (didn't work)" : ""}</summary>
              <h3>Sent</h3><pre tabIndex={0}>{c.tool} {raw(c.request ?? {})}</pre>
              {c.result !== undefined && <><h3>Received</h3><pre tabIndex={0}>{raw(c.result)}</pre></>}
            </details>
          ))}
          {open === "docs" && work.passages.length > 0 && (
            <ul>{work.passages.map((p) => <li key={p.id}>{p.id}: {p.title}{p.used ? " (used in the answer)" : ""}</li>)}</ul>
          )}
          <button type="button" className="tool-btn" onClick={() => setOpen(null)}>Close</button>
        </div>
      )}
    </section>
  );
}

/** The live trace of the answer being written: where it is now, and the stations on demand. */
function LiveTrace({ spans, ended, running, simulated, expanded, setExpanded }: { spans: import("@/lib/trace/types").TraceSpan[]; ended: boolean; running: boolean; simulated: boolean; expanded: boolean; setExpanded: (v: boolean) => void }) {
  const now = activeAt(spans);
  // The finished answer has its own "How I got this answer" line: close this one so the steps are not shown twice.
  useEffect(() => { if (!running) setExpanded(false); }, [running, setExpanded]);
  // A station clicked in the 3D world while the answer is being made: open the live steps there.
  const { asked } = useSceneLink();
  useEffect(() => { if (asked && running) setExpanded(true); }, [asked?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // Said once per place, not on every step: the status region is always there, only its text changes.
  const place = now && running ? `Now at the ${stationName(stationOf(now.kind))}` : running ? "" : summaryOf(spans);
  return (
    <section className={`work ${expanded ? "work-open" : ""}`} aria-label="How this answer is made">
      <p className="work-now">
        {simulated && <strong>Simulation. </strong>}<span role="status">{place}</span>{" "}
        <button type="button" className="work-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Hide steps" : "Show how"}</button>
      </p>
      {expanded && <TraceView spans={spans} ended={ended} live simulated={simulated} ask={running ? asked : null} />}
    </section>
  );
}
