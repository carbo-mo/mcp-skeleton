"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ALLOWED_DOC_EXTENSIONS, formatBytes, isAllowedDoc, MAX_DOC_BYTES, type UploadedDoc } from "@/lib/doc-types";

interface UploadRow {
  key: string;
  name: string;
  status: "uploading" | "done" | "error";
  message?: string;
}

export default function DocsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [docs, setDocs] = useState<UploadedDoc[]>([]);
  const [shared, setShared] = useState<UploadedDoc[]>([]);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [dragging, setDragging] = useState(false);
  const [loadError, setLoadError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = uploads.some((u) => u.status === "uploading");

  const refresh = useCallback(async () => {
    const res = await fetch("/api/docs", { cache: "no-store" });
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!res.ok) {
      setLoadError("Couldn't load the uploaded files.");
      return;
    }
    setLoadError("");
    setDocs(((await res.json()) as { docs: UploadedDoc[] }).docs);
    const sharedRes = await fetch("/api/shared", { cache: "no-store" });
    if (sharedRes.ok) setShared(((await sharedRes.json()) as { files: UploadedDoc[] }).files);
  }, []);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose, refresh]);

  const setRow = (key: string, patch: Partial<UploadRow>) =>
    setUploads((prev) => prev.map((u) => (u.key === key ? { ...u, ...patch } : u)));

  const uploadFiles = async (files: File[]) => {
    const rows = files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, file: f }));
    setUploads((prev) => [...rows.map(({ key, name }) => ({ key, name, status: "uploading" as const })), ...prev]);

    for (const { key, file } of rows) {
      if (!isAllowedDoc(file.name)) {
        setRow(key, { status: "error", message: "Unsupported file type" });
        continue;
      }
      if (file.size > MAX_DOC_BYTES) {
        setRow(key, { status: "error", message: `Larger than ${formatBytes(MAX_DOC_BYTES)}` });
        continue;
      }
      const body = new FormData();
      body.append("file", file);
      try {
        const res = await fetch("/api/docs", { method: "POST", body });
        const json = (await res.json().catch(() => ({}))) as { doc?: UploadedDoc; error?: string };
        if (res.ok && json.doc) {
          const renamed = json.doc.name !== file.name ? `Saved as ${json.doc.name}` : undefined;
          setRow(key, { status: "done", message: renamed });
        } else {
          setRow(key, { status: "error", message: json.error ?? `Upload failed (${res.status})` });
        }
      } catch {
        setRow(key, { status: "error", message: "Connection lost" });
      }
    }
    if (inputRef.current) inputRef.current.value = "";
    await refresh();
  };

  const remove = async (name: string) => {
    if (!window.confirm(`Delete ${name} from the server?`)) return;
    await fetch(`/api/docs/${encodeURIComponent(name)}`, { method: "DELETE" });
    await refresh();
  };

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="docs-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="docs-title">Documentation</h2>
          <button className="btn btn-ghost modal-close" onClick={onClose} disabled={busy} aria-label="Close">
            ×
          </button>
        </div>
        <p className="muted small modal-intro">
          Upload documents about your system: the OpenAPI or Swagger spec, PDFs, Word files, sample
          responses. Files are saved privately on the server. The assistant can search
          the ones it can read, and passages may be sent to the Azure AI models.
        </p>

        <label
          className={`dropzone ${dragging ? "dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const files = [...e.dataTransfer.files];
            if (files.length) void uploadFiles(files);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ALLOWED_DOC_EXTENSIONS.join(",")}
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              if (files.length) void uploadFiles(files);
            }}
          />
          <span className="dropzone-title">Drop files here or click to choose</span>
          <span className="muted small">
            Up to {formatBytes(MAX_DOC_BYTES)} each · JSON, YAML, PDF, Word, Excel, Markdown, ZIP…
          </span>
        </label>

        {uploads.length > 0 && (
          <ul className="upload-list">
            {uploads.map((u) => (
              <li key={u.key} className={`upload-${u.status}`}>
                <span className="activity-icon" aria-hidden>
                  {u.status === "uploading" ? <span className="spinner" /> : u.status === "done" ? "✓" : "!"}
                </span>
                <span className="upload-name">{u.name}</span>
                {u.message && <span className="small upload-msg">{u.message}</span>}
              </li>
            ))}
          </ul>
        )}

        {shared.length > 0 && (
          <>
            <h3 className="docs-heading">Files to download ({shared.length})</h3>
            <ul className="doc-list">
              {shared.map((f) => (
                <li key={f.name}>
                  <div className="doc-meta">
                    <span className="doc-name" title={f.name}>
                      {f.name}
                    </span>
                    <span className="muted small">
                      {formatBytes(f.size)} · {new Date(f.uploadedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                  </div>
                  <a className="btn btn-primary btn-small" href={`/api/shared/${encodeURIComponent(f.name)}`} download={f.name}>
                    Download
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}

        <h3 className="docs-heading">On the server ({docs.length})</h3>
        {loadError && <p className="msg-error">{loadError}</p>}
        {docs.length === 0 && !loadError ? (
          <p className="muted small">No documents uploaded yet.</p>
        ) : (
          <ul className="doc-list">
            {docs.map((d) => (
              <li key={d.name}>
                <div className="doc-meta">
                  <span className="doc-name" title={d.name}>
                    {d.name}
                  </span>
                  <span className="muted small">
                    {formatBytes(d.size)} · {new Date(d.uploadedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                  </span>
                </div>
                <button className="history-delete doc-delete" onClick={() => void remove(d.name)} aria-label={`Delete ${d.name}`} title="Delete">
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
