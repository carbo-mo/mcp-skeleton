"use client";

import { KIND_ICON, type Choice, type NextStep } from "@/lib/replies";

/**
 * Next steps under the latest answer, stacked like containers on the quay: each one a single click away.
 * Only the latest answer shows them; older ones would ask about a moment that has passed.
 */
export function NextSteps({ steps, onAsk }: { steps: NextStep[]; onAsk: (q: string) => void }) {
  return (
    <nav className="next" aria-label="Suggested next steps">
      <p className="next-title">Next stop</p>
      <div className="next-row">
        {steps.map((s, i) => (
          <button
            key={s.ask}
            type="button"
            className={`next-chip next-${s.kind}`}
            style={{ animationDelay: `${i * 90}ms` }}
            onClick={() => onAsk(s.ask)}
            title={s.ask}
          >
            <span className="next-icon" aria-hidden>{KIND_ICON[s.kind]}</span>
            <span>{s.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

/**
 * A question from the assistant with its answers as buttons. Once answered, the picked option stays visible,
 * so the conversation still reads correctly later.
 */
export function ChoiceCard({ choice, onAsk, onOther, active, answer }: {
  choice: Choice;
  onAsk: (q: string) => void;
  onOther: () => void;
  /** The latest message and nothing chosen yet. */
  active: boolean;
  /** What the person said next, if anything. */
  answer?: string;
}) {
  const picked = choice.options.findIndex((o) => o.reply === answer);
  const answeredElse = !active && answer !== undefined && picked < 0;
  return (
    <fieldset className={`choice ${active ? "choice-open" : "choice-closed"}`} disabled={!active}>
      <legend className="choice-q">{choice.question}</legend>
      <div className="choice-grid">
        {choice.options.map((o, i) => (
          <button
            key={o.reply}
            type="button"
            className={`choice-opt ${i === picked ? "choice-picked" : ""}`}
            style={{ animationDelay: `${i * 70}ms` }}
            onClick={() => onAsk(o.reply)}
            aria-pressed={i === picked}
          >
            <span className="choice-num" aria-hidden>{i + 1}</span>
            <span className="choice-text">
              <span className="choice-label">{o.label}</span>
              {o.detail && <span className="choice-detail">{o.detail}</span>}
            </span>
          </button>
        ))}
        {choice.other && active && (
          <button type="button" className="choice-opt choice-other" onClick={onOther}>
            <span className="choice-num" aria-hidden>✎</span>
            <span className="choice-text"><span className="choice-label">Something else</span><span className="choice-detail">Type your own answer</span></span>
          </button>
        )}
      </div>
      {answeredElse && <p className="choice-note">You answered in your own words.</p>}
    </fieldset>
  );
}
