import { planProgress, type StepStatus } from "@/lib/plan";
import type { ToolEvent } from "@/lib/types";

const WORD: Record<StepStatus, string> = { pending: "Next", active: "Working…", done: "Done", failed: "Didn't work", skipped: "Not done" };
const MARK: Record<StepStatus, string> = { pending: "", active: "", done: "✓", failed: "!", skipped: "–" };

/** The assistant's plan, checked off by the lookups that really ran. */
export default function PlanList({ tools, finished }: { tools: ToolEvent[]; finished: boolean }) {
  const steps = planProgress(tools, finished);
  if (!steps.length) return null;
  return (
    <ol className="plan" aria-label="Plan">
      {steps.map((s) => (
        <li key={s.id} className={`plan-${s.status}`}>
          <span className="plan-stone" aria-hidden>{MARK[s.status]}</span>
          <span>{s.label}</span>
          <span className="plan-state">{WORD[s.status]}</span>
        </li>
      ))}
    </ol>
  );
}
