"use client";

import { useState } from "react";
import { bus } from "@/events/bus";
import { APP } from "@/config/app";

interface Change { field: string; label: string; before: string | null; after: string | null }
/** What any prepare_*_update tool returns: a change id, the before/after rows, plus the record's own ids (post_id, …). */
export interface PreparedUpdate {
  change_id: string; changes: Change[]; expires_in_minutes: number;
  [id: string]: unknown;
  /** Set when the chat is reloaded after someone pressed Confirm. */
  confirmed?: { outcome?: unknown; error?: string };
}
interface Outcome { result: string; message: string; changes: Change[]; other_changed_fields: string[] }

function Changes({ rows, after }: { rows: Change[]; after: string }) {
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th>Field</th><th>Old</th><th>{after}</th></tr></thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.field}><td>{c.label}</td><td>{c.before ?? "—"}</td><td><strong>{c.after ?? "—"}</strong></td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "post id 1": the record's ids, from fields ending in _id, _number or _code. */
function recordName(d: PreparedUpdate): string {
  return Object.entries(d)
    .filter(([k, v]) => k !== "change_id" && /(_id|_number|_code)$/.test(k) && (typeof v === "string" || typeof v === "number"))
    .map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`)
    .join(", ");
}

/** `applyTool` saves the change once a person confirms, e.g. apply_post_update for prepare_post_update. */
export default function ConfirmUpdate({ d, applyTool }: { d: PreparedUpdate; applyTool: string }) {
  const [state, setState] = useState<"waiting" | "saving" | "cancelled" | "finished">(d.confirmed ? "finished" : "waiting");
  const [error, setError] = useState(d.confirmed?.error ?? "");
  const [outcome, setOutcome] = useState<Outcome | undefined>(d.confirmed?.outcome as Outcome | undefined);

  const confirm = async () => {
    setState("saving");
    setError("");
    try {
      const res = await fetch("/api/confirm-update", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changeId: d.change_id, tool: applyTool }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; outcome?: Outcome };
      if (res.ok && body.outcome) {
        bus.emit({ type: "confirm.done", outcome: body.outcome.result === "saved" ? "saved" : "problem" });
        setOutcome(body.outcome);
        setState("finished");
      } else {
        setError(body.error ?? "We don't know whether the change was saved. Check the record before trying again.");
        // Only these are certain to have left the change unused.
        const canRetry = [400, 401, 503].includes(res.status);
        if (!canRetry) bus.emit({ type: "confirm.done", outcome: "problem" });
        setState(canRetry ? "waiting" : "finished");
      }
    } catch {
      bus.emit({ type: "confirm.done", outcome: "problem" });
      setError("The connection was lost, so we don't know whether the change was saved. Check the record before trying again.");
      setState("finished");
    }
  };

  return (
    <div className="card">
      <p><strong>Change {recordName(d) || "this record"}</strong></p>
      {outcome ? (
        <>
          <p className={outcome.result === "saved" ? "" : "overdue"}><strong>{outcome.message}</strong></p>
          <Changes rows={outcome.changes} after={`Now in ${APP.apiName}`} />
          {outcome.other_changed_fields.length > 0 && <p className="overdue">Other fields that also changed: {outcome.other_changed_fields.join(", ")}</p>}
        </>
      ) : (
        <>
          <Changes rows={d.changes} after="New" />
          {state === "cancelled" && <p className="muted">Cancelled. Nothing was saved.</p>}
          {(state === "waiting" || state === "saving") && (
            <form className="confirm-row" onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
              <button className="btn btn-primary" disabled={state === "saving"}>{state === "saving" ? "Saving…" : "Confirm and save"}</button>
              <button type="button" className="btn btn-ghost" disabled={state === "saving"} onClick={() => { bus.emit({ type: "confirm.done", outcome: "cancelled" }); setState("cancelled"); }}>Cancel</button>
            </form>
          )}
          {state === "waiting" && <p className="muted small">Nothing is saved yet. This expires {d.expires_in_minutes} minutes after it was prepared.</p>}
        </>
      )}
      {error && <p className="overdue">{error}</p>}
    </div>
  );
}
