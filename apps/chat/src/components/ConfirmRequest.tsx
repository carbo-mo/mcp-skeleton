"use client";

import { useState } from "react";
import { bus } from "@/events/bus";
import { APP } from "@/config/app";

export interface PreparedRequest {
  change_id: string; request_id: string; path: string; query: { name: string; value: string }[]; body: string; warning: string; expires_in_minutes: number;
  /** Set when the chat is reloaded after someone pressed Confirm. */
  confirmed?: { outcome?: unknown; error?: string };
}
interface Sent { outcome: "ok" | "refused" | "unknown"; status: number | null; message: string; response: string; truncated: boolean }

export function SentResult({ d }: { d: Sent }) {
  return (
    <>
      <p className={d.outcome === "ok" ? "" : "overdue"}><strong>{d.message}</strong>{d.status ? ` (code ${d.status})` : ""}</p>
      {d.response && <pre className="request-body" tabIndex={0} aria-label="Answer from the API">{pretty(d.response)}</pre>}
      {d.truncated && <p className="muted small">The answer was long, so only the first part is shown.</p>}
    </>
  );
}

function pretty(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

export default function ConfirmRequest({ d }: { d: PreparedRequest }) {
  const [state, setState] = useState<"waiting" | "sending" | "cancelled" | "finished">(d.confirmed ? "finished" : "waiting");
  const [error, setError] = useState(d.confirmed?.error ?? "");
  const [sent, setSent] = useState<Sent | undefined>(d.confirmed?.outcome as Sent | undefined);
  const query = d.query.map((q) => `${q.name}=${q.value}`).join("&");

  const confirm = async () => {
    setState("sending");
    setError("");
    try {
      const res = await fetch("/api/confirm-update", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ changeId: d.change_id, tool: "apply_api_request" }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string; outcome?: Sent };
      if (res.ok && body.outcome) {
        bus.emit({ type: "confirm.done", outcome: body.outcome.outcome === "ok" ? "saved" : "problem" });
        setSent(body.outcome);
        setState("finished");
      } else {
        setError(body.error ?? "We don't know whether it worked. Check the record before trying again.");
        const canRetry = [400, 401, 503].includes(res.status);
        if (!canRetry) bus.emit({ type: "confirm.done", outcome: "problem" });
        setState(canRetry ? "waiting" : "finished");
      }
    } catch {
      bus.emit({ type: "confirm.done", outcome: "problem" });
      setError("The connection was lost, so we don't know whether it worked. Check the record before trying again.");
      setState("finished");
    }
  };

  return (
    <div className="card">
      <p><strong>Send this request to {APP.apiName}</strong></p>
      <p className="request-line"><code>{d.request_id.split(" ")[0]} {d.path}{query && `?${query}`}</code></p>
      {d.body && <pre className="request-body" tabIndex={0} aria-label="Data to send">{d.body}</pre>}
      {(state === "waiting" || state === "sending") && (
        <>
          <p className="overdue">{d.warning}</p>
          <div className="confirm-row">
            <button type="button" className="btn btn-primary" disabled={state === "sending"} onClick={() => void confirm()}>{state === "sending" ? "Sending…" : "Confirm and send"}</button>
            <button type="button" className="btn btn-ghost" disabled={state === "sending"} onClick={() => { bus.emit({ type: "confirm.done", outcome: "cancelled" }); setState("cancelled"); }}>Cancel</button>
          </div>
        </>
      )}
      {state === "waiting" && <p className="muted small">Nothing is sent yet. This expires {d.expires_in_minutes} minutes after it was prepared.</p>}
      {state === "cancelled" && <p className="muted">Cancelled. Nothing was sent.</p>}
      {sent && <SentResult d={sent} />}
      {error && <p className="overdue">{error}</p>}
    </div>
  );
}
