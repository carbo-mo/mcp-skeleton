"use client";

import { useState } from "react";
import { SHOW_CHART } from "@/lib/chart-names";
import { OPEN_SOURCE } from "@/lib/citations";
import { SHOW_PLAN } from "@/lib/plan";
import { REPLY_TOOLS } from "@/lib/replies";
import type { ToolEvent } from "@/lib/types";
import { activityLabel } from "./ToolCard";

/** Each lookup is a container. They load one by one, then fold into one line. */
export default function LookupStack({ tools, streaming }: { tools: ToolEvent[]; streaming: boolean }) {
  const [open, setOpen] = useState(false);
  const lookups = tools.filter((t) => t.name !== SHOW_CHART && t.name !== SHOW_PLAN && t.name !== OPEN_SOURCE && !REPLY_TOOLS.has(t.name));
  if (!lookups.length) return null;
  const failed = lookups.filter((t) => t.status === "error").length;
  const label = `${lookups.length} lookup${lookups.length === 1 ? "" : "s"}${failed ? `, ${failed} didn't work` : ""}`;
  if (streaming) {
    return (
      <ul className="tool-cards" aria-label="Lookups">
        {lookups.map((t, i) => (
          <li key={t.id} className={`tool-card tool-${t.status}`}>
            <span className={`box box-${i % 3} box-drop box-${t.status}`} aria-hidden />
            <span>{activityLabel(t)}{t.status === "error" && t.error ? `: ${t.error}` : ""}</span>
            <span className="tool-state">{t.status === "running" ? "Working…" : t.status === "done" ? "Done" : "Didn't work"}</span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="lookups">
      <button type="button" className="lookups-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="stack" aria-hidden>
          {lookups.slice(0, 8).map((t, i) => <span key={t.id} className={`box box-${i % 3} box-${t.status}`} />)}
        </span>
        <span aria-live="polite">{label}</span>
        <span className="chev" aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <ul>
          {lookups.map((t) => (
            <li key={t.id} className={t.status === "error" ? "lookup-bad" : ""}>
              {activityLabel(t)}
              {t.status === "error" && t.error && `: ${t.error}`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
