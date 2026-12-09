"use client";

import { useEffect, useState } from "react";

/** "Open page 12": shows a document-search PDF at that page, inside the app (view only, no download link). */
export default function PdfPage({ document, page }: { document: string; page: number }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  return (
    <>
      <button type="button" className="link pdf-open" onClick={() => setOpen(true)}>
        Open page {page}
      </button>
      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div className="modal pdf-modal" role="dialog" aria-modal="true" aria-label={`${document}, page ${page}`} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>
                {document} · page {page}
              </h2>
              <button type="button" className="modal-close" aria-label="Close" onClick={() => setOpen(false)}>
                ×
              </button>
            </div>
            <iframe className="pdf-frame" title={`${document}, page ${page}`} src={`/api/docs/${encodeURIComponent(document)}/view#page=${page}&toolbar=0&navpanes=0`} />
          </div>
        </div>
      )}
    </>
  );
}
