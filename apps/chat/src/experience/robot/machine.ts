import { APP } from "../../config/app";
import type { Stamped } from "../../events/types";

export const ROBOT_STATES = ["idle", "listening", "thinking", "retrieving", "calling_tool", "streaming", "success", "error", "needs_input", "guiding"] as const;
export type RobotState = (typeof ROBOT_STATES)[number];

/** Everything the robot knows. Built only from real events. */
export interface Activity {
  requestId: string | null;
  typing: boolean;
  searches: readonly string[];
  calls: readonly string[];
  speaking: boolean;
  worked: boolean;
  failed: boolean;
  waiting: boolean;
  /** A plan has steps left. */
  guiding: Readonly<Record<string, boolean>>;
  flash: { state: "success" | "error"; until: number } | null;
}

export const QUIET: Activity = { requestId: null, typing: false, searches: [], calls: [], speaking: false, worked: false, failed: false, waiting: false, guiding: {}, flash: null };
const FLASH_MS = { success: 2200, error: 4000 };
const without = (xs: readonly string[], x: string) => xs.filter((y) => y !== x);

export function reduce(a: Activity, e: Stamped): Activity {
  const flash = (state: "success" | "error") => ({ state, until: e.at + FLASH_MS[state] });
  switch (e.type) {
    case "user.typing":
      return { ...a, typing: e.active, flash: e.active ? null : a.flash };
    case "llm.request.start":
      return { ...QUIET, requestId: e.requestId };
    case "chat.reset":
      return { ...QUIET, typing: a.typing };
    case "plan.created":
      return { ...a, guiding: Object.fromEntries(e.steps.map((s) => [s.id, true])) };
    case "plan.step.update":
      return { ...a, guiding: { ...a.guiding, [e.stepId]: e.status === "pending" || e.status === "active" } };
    case "llm.token":
      return e.requestId === a.requestId ? { ...a, speaking: true, flash: null } : a;
    case "rag.query.start":
      return { ...a, searches: [...a.searches, e.callId], speaking: false };
    case "rag.chunks":
      return { ...a, searches: without(a.searches, e.callId), worked: true };
    case "mcp.call.start":
      return { ...a, calls: [...a.calls, e.callId], speaking: false };
    case "mcp.call.success":
      return { ...a, calls: without(a.calls, e.callId), worked: true };
    case "mcp.call.error":
      return { ...a, calls: without(a.calls, e.callId), searches: without(a.searches, e.callId), failed: true, flash: flash("error") };
    case "confirm.needed":
      return { ...a, waiting: true };
    case "confirm.done":
      return { ...a, waiting: false, flash: e.outcome === "saved" ? flash("success") : e.outcome === "cancelled" ? null : flash("error") };
    case "llm.request.end": {
      if (e.requestId !== a.requestId) return a;
      const rest = { ...QUIET, typing: a.typing, waiting: e.outcome === "done" && a.waiting };
      if (e.outcome === "error") return { ...rest, flash: flash("error") };
      if (e.outcome === "stopped") return rest;
      // Happy only when lookups really worked; a plain chat answer is not an achievement.
      return { ...rest, flash: a.failed ? a.flash : a.worked && !a.waiting ? flash("success") : null };
    }
    case "chart.shown":
    case "rag.chunks.used":
    case "trace.span":
    case "trace.restore":
      return a;
  }
}

export function stateOf(a: Activity, now: number): RobotState {
  if (a.flash && now < a.flash.until) return a.flash.state;
  if (a.requestId) {
    if (a.calls.length) return "calling_tool";
    if (a.searches.length) return "retrieving";
    return a.speaking ? "streaming" : Object.values(a.guiding).some(Boolean) ? "guiding" : "thinking";
  }
  if (a.typing) return "listening";
  return a.waiting ? "needs_input" : "idle";
}

export const CAPTIONS: Record<RobotState, string> = {
  idle: "Ready when you are",
  listening: "Listening",
  thinking: "Thinking",
  retrieving: "Searching the documents",
  calling_tool: `Asking ${APP.apiName}`,
  streaming: "Answering",
  success: "Done",
  error: "Something didn’t work",
  needs_input: "Waiting for you",
  guiding: "Working through the plan",
};
