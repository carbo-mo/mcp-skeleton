"use client";

import { useEffect, useState } from "react";
import { KIND_ICON } from "@/lib/replies";
import { WELCOME } from "@/config/app";

export const JOBS = WELCOME.jobs;

export default function WelcomeScreen({ onAsk, onAttach }: { onAsk: (q: string) => void; onAttach?: () => void }) {
  // Set after loading: the server's clock may be in another time zone.
  const [hello, setHello] = useState("Hello");
  useEffect(() => {
    const h = new Date().getHours();
    setHello(h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");
  }, []);
  return (
    <div className="welcome">
      <h2>{hello}. {WELCOME.heading}</h2>
      <p>{WELCOME.intro}</p>
      {onAttach && (
        <div className="next-row">
          <button type="button" className="next-chip next-file" onClick={onAttach} title="Attach a document, spreadsheet or email">
            <span className="next-icon" aria-hidden>{KIND_ICON.file}</span>
            <span>{WELCOME.attach}</span>
          </button>
        </div>
      )}
      <div className="jobs">
        {JOBS.map((j) => (
          <section key={j.name}>
            <h3>{j.name}</h3>
            {j.asks.map((q) => <button key={q} type="button" onClick={() => onAsk(q)}>{q}</button>)}
          </section>
        ))}
      </div>
    </div>
  );
}
