import type { RobotState } from "../robot/machine";

export type Cue = "send" | "lookup" | "done" | "problem" | "attention";
export interface Heard { state: RobotState }

/** The sound for a change, or null. Every sound repeats something that is also on screen as text. */
export function cueFor(before: Heard, now: Heard): Cue | null {
  if (now.state === before.state) return null;
  switch (now.state) {
    case "thinking":
      return before.state === "idle" || before.state === "listening" ? "send" : null;
    case "retrieving":
    case "calling_tool":
      return "lookup";
    case "success":
      return "done";
    case "error":
      return "problem";
    case "needs_input":
      return "attention";
    default:
      return null;
  }
}
