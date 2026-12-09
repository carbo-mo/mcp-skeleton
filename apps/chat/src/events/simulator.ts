import type { StreamEvent } from "../lib/types";
import { TRACE_QUESTION, traceScript } from "./trace-demo";

/** A scripted chat with made-up data. It goes through the same path as a real answer, but nothing leaves the browser. */
export const DEMO_QUESTION = "Who is user 1, and what have they written lately?";

const words = (text: string): StreamEvent[] => (text.match(/\S+\s*/g) ?? []).map((delta) => ({ type: "text", delta }));
export interface Step { wait: number; event: StreamEvent }
const at = (wait: number, event: StreamEvent): Step => ({ wait, event });
const pause = (ms: number): Step => at(ms, { type: "text", delta: "" });

const user = { id: 1, name: "Example Person", username: "example", company: "Example Company", website: "example.org" };
const posts = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, user_id: 1, title: `Example post number ${i + 1}` }));

export const DEMO_SCRIPT: Step[] = [
  at(1000, { type: "tool_start", id: "d0", name: "show_plan", args: {} }),
  at(200, { type: "tool_result", id: "d0", ok: true, data: { steps: [
    { label: "Read how users and posts link", tool: "search_docs" }, { label: "Look up the user", tool: "get_user" }, { label: "List their posts", tool: "list_posts" },
  ] } }),
  at(1400, { type: "tool_start", id: "d1", name: "search_docs", args: { query: "users and posts" } }),
  at(1500, { type: "tool_result", id: "d1", ok: true, data: { sources: [{ id: "S1", document: "Example guide", section: "Users and posts" }] } }),
  at(500, { type: "tool_start", id: "d2", name: "get_user", args: { user_id: 1 } }),
  at(1200, { type: "tool_result", id: "d2", ok: true, data: user }),
  at(400, { type: "tool_start", id: "d3", name: "list_posts", args: { user_id: 1 } }),
  at(1500, { type: "tool_result", id: "d3", ok: true, data: { posts, page: 1, page_size: 10, total: 8, has_more: false } }),
  ...words("**User 1 is Example Person** at Example Company. They have written **8 posts** [S1].\n\nThis is a simulation with made-up data.").map((e) => at(55, e)),
  at(300, { type: "done" }),
];

export const TOUR_QUESTION = "Show me user 1's posts and chart them.";

/** About half a minute: plan, documents, user, posts and a chart. */
export const TOUR_SCRIPT: Step[] = [
  at(2500, { type: "tool_start", id: "t0", name: "show_plan", args: {} }),
  at(300, { type: "tool_result", id: "t0", ok: true, data: { steps: [
    { label: "Read how posts work", tool: "search_docs" }, { label: "Look up the user", tool: "get_user" },
    { label: "List their posts", tool: "list_posts" }, { label: "Chart them", tool: "show_chart" }
  ] } }),
  at(2500, { type: "tool_start", id: "t1", name: "search_docs", args: { query: "posts" } }),
  at(3000, { type: "tool_result", id: "t1", ok: true, data: { sources: [{ id: "S1", document: "Example guide", section: "Posts" }] } }),
  pause(1500),
  at(500, { type: "tool_start", id: "t2", name: "get_user", args: { user_id: 1 } }),
  at(2000, { type: "tool_result", id: "t2", ok: true, data: user }),
  at(500, { type: "tool_start", id: "t3", name: "list_posts", args: { user_id: 1 } }),
  at(2500, { type: "tool_result", id: "t3", ok: true, data: { posts, page: 1, page_size: 10, total: 8, has_more: false } }),
  ...words("User 1 has written eight posts [S1]. ").map((e) => at(90, e)),
  at(500, { type: "tool_start", id: "t4", name: "show_chart", args: { title: "Title length per post", source: "list_posts" } }),
  at(800, { type: "tool_result", id: "t4", ok: true, data: {
    title: "Title length per post (simulation)", kind: "bar", unit: "",
    points: posts.map((p) => ({ label: `Post ${p.id}`, value: p.title.length + (p.id % 3) * 4 })), notes: ["Made-up numbers for the simulation."],
  } }),
  pause(2500),
  ...words("The chart compares their titles. This was a simulation with made-up data.").map((e) => at(90, e)),
  pause(4500),
  at(300, { type: "done" }),
];

export const DEMOS = {
  tour: { question: TOUR_QUESTION, script: TOUR_SCRIPT },
  day: { question: DEMO_QUESTION, script: DEMO_SCRIPT },
  // Built on every run, so each run is a new answer with its own trace.
  trace: { question: TRACE_QUESTION, get script(): Step[] { return traceScript(); } },
};
export type DemoName = keyof typeof DEMOS;

/** Plays the script until it ends or `signal` stops it. */
export async function playScript(steps: Step[], onEvent: (e: StreamEvent) => void, signal: AbortSignal, speed = 1): Promise<void> {
  for (const s of steps) {
    await new Promise<void>((resolve) => {
      const t = setTimeout(finish, s.wait / speed);
      function finish() {
        clearTimeout(t);
        signal.removeEventListener("abort", finish);
        resolve();
      }
      if (signal.aborted) finish();
      else signal.addEventListener("abort", finish);
    });
    if (signal.aborted) return;
    onEvent(s.event);
  }
}
