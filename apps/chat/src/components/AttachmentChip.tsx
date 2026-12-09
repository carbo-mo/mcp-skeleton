"use client";

import { useState } from "react";
import { KIND_LABEL, type AttachmentInfo } from "@/lib/attachment-types";
import { formatBytes } from "@/lib/doc-types";

/** A file being attached in the composer: uploading, ready, or failed. */
export interface DraftAttachment {
  key: string;
  name: string;
  status: "uploading" | "ready" | "error";
  info?: AttachmentInfo;
  message?: string;
}

export function DraftChip({ d, onRemove }: { d: DraftAttachment; onRemove: () => void }) {
  return (
    <span className={`att-chip att-${d.status}`} title={d.message ?? d.name}>
      <span className="att-name">{d.name}</span>
      <span className="att-meta">
        {d.status === "uploading" ? "Uploading…" : d.status === "error" ? d.message : d.info ? `${KIND_LABEL[d.info.kind]} · ${formatBytes(d.info.size)}` : ""}
      </span>
      <button type="button" className="att-x" onClick={onRemove} aria-label={`Remove ${d.name}`} disabled={d.status === "uploading"}>
        ×
      </button>
    </span>
  );
}

/** A sent file in a user message: download it, or add it to document search for everyone. */
export function SentChip({ a, canAdd }: { a: AttachmentInfo; canAdd: boolean }) {
  const [state, setState] = useState<{ status: "idle" | "adding" | "added" | "error"; message?: string }>({ status: "idle" });

  const add = async () => {
    setState({ status: "adding" });
    try {
      const res = await fetch(`/api/attachments/${a.id}/library`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const json = (await res.json().catch(() => ({}))) as { doc?: { name: string }; error?: string };
      setState(res.ok && json.doc ? { status: "added", message: `Added to document search as ${json.doc.name}` } : { status: "error", message: json.error ?? `Failed (${res.status})` });
    } catch {
      setState({ status: "error", message: "Connection lost" });
    }
  };

  return (
    <span className="att-chip att-sent">
      <a className="att-name" href={`/api/attachments/${a.id}`} download={a.name} title={`Download ${a.name}`}>
        {a.name}
      </a>
      <span className="att-meta">
        {KIND_LABEL[a.kind]} · {formatBytes(a.size)}
        {!a.hasText && a.kind !== "image" ? " · scanned" : ""}
      </span>
      {canAdd && a.hasText && state.status !== "added" && (
        <button type="button" className="att-add" onClick={() => void add()} disabled={state.status === "adding"}>
          {state.status === "adding" ? "Adding…" : "Add to document search"}
        </button>
      )}
      {state.message && (
        <span className={`att-note ${state.status === "error" ? "att-note-error" : ""}`} role="status">
          {state.message}
        </span>
      )}
    </span>
  );
}
