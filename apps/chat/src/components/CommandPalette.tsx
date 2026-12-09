"use client";

import { useEffect, useRef, useState } from "react";

export interface Command { id: string; group: string; label: string; run: () => void }

/** Every word must appear, in any order. */
export function matchCommands(commands: Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((c) => words.every((w) => `${c.group} ${c.label}`.toLowerCase().includes(w))).slice(0, 12);
}

export default function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Command[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const found = matchCommands(commands, query);
  const index = Math.min(at, Math.max(0, found.length - 1));

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
    } else if (!open) {
      // Cleared on closing, so fast typing after reopening never joins the old search.
      setQuery("");
      setAt(0);
      if (d.open) d.close();
    }
  }, [open]);
  useEffect(() => {
    document.getElementById(`cmd-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [index, query]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  return (
    <dialog ref={ref} className="palette" aria-label="Quick actions" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="palette-body">
        <input
          value={query} placeholder="Search actions and chats…" aria-label="Search actions and chats" role="combobox" autoComplete="off"
          aria-expanded="true" aria-controls="cmd-list" aria-activedescendant={found.length ? `cmd-${index}` : undefined}
          onChange={(e) => { setQuery(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(index + 1, found.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(index - 1, 0)); }
            else if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); run(found[index]); }
          }}
        />
        <ul id="cmd-list" role="listbox" aria-label="Actions">
          {found.map((c, i) => (
            <li key={c.id} id={`cmd-${i}`} role="option" aria-selected={i === index} onPointerMove={() => setAt(i)} onClick={() => run(c)}>
              <span>{c.label}</span><em>{c.group}</em>
            </li>
          ))}
        </ul>
        {!found.length && <p>Nothing matches. Try another word.</p>}
      </div>
    </dialog>
  );
}
