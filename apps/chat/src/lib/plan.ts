/** Safe to import in the browser (no server code). */
export const SHOW_PLAN = "show_plan";
export interface PlanStep { id: string; label: string; tool: string }
export type StepStatus = "pending" | "active" | "done" | "failed" | "skipped";
export interface PlanTool { id: string; name: string; status: "running" | "done" | "error"; data?: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function stepsOf(t: PlanTool): PlanStep[] {
  if (t.name !== SHOW_PLAN || t.status !== "done" || !isObj(t.data) || !Array.isArray(t.data.steps)) return [];
  return t.data.steps.filter(isObj).map((s, i) => ({ id: `${t.id}-${i}`, label: String(s.label ?? ""), tool: String(s.tool ?? "") }));
}

/**
 * Where the latest plan stands. Worked out from the calls that really ran, never from what the model says:
 * a call moves the first waiting step that uses the same tool, or retries a failed one.
 */
export function planProgress(tools: readonly PlanTool[], finished: boolean): (PlanStep & { status: StepStatus })[] {
  let at = tools.length - 1;
  while (at >= 0 && !stepsOf(tools[at]!).length) at--;
  if (at < 0) return [];
  const steps = stepsOf(tools[at]!).map((s) => ({ ...s, status: "pending" as StepStatus }));
  for (const t of tools.slice(at + 1)) {
    const step = steps.find((s) => s.tool === t.name && s.status === "pending") ?? steps.find((s) => s.tool === t.name && s.status === "failed");
    if (step) step.status = t.status === "running" ? "active" : t.status === "done" ? "done" : "failed";
  }
  if (finished) for (const s of steps) if (s.status === "pending" || s.status === "active") s.status = "skipped";
  return steps;
}
