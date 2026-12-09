import { Tracer } from "../lib/trace/tracer";
import type { ApiEndpoint, SearchTraceInfo } from "../lib/trace/tool-trace";
import type { RagHit } from "../lib/trace/types";
import type { StreamEvent } from "../lib/types";
import type { Step } from "./simulator";

/**
 * "?demo=trace": about a minute of made-up work that shows every part of the Trace World. The spans come from
 * the real Tracer, driven by a pretend clock, so they have exactly the shape of a real answer's trace. Every
 * span is marked as not measured, and the chat shows "Simulation".
 */
export const TRACE_QUESTION = "Which posts has user 1 written, and what do the docs say about editing a post?";

const user = { id: 1, name: "Example Person", username: "example", company: "Example Company", website: "example.org" };
const posts = { posts: Array.from({ length: 6 }, (_, i) => ({ id: i + 1, user_id: 1, title: `Example post number ${i + 1}` })), page: 1, page_size: 10, total: 6, has_more: false };
const hits: RagHit[] = [
  { id: "S1", document: "Example guide", section: "Editing a post", kind: "guide", score: 0.91, rankBefore: 4, rankAfter: 1 },
  { id: "S2", document: "Example guide", section: "Posts", kind: "guide", score: 0.74, rankBefore: 1, rankAfter: 2 },
  { id: "S3", document: "Example API notes", section: "PATCH /posts/{id}", kind: "guide", score: 0.52, rankBefore: 2, rankAfter: 3 },
  { id: "S4", document: "Example API notes", section: "Users", kind: "guide", score: 0.31, rankBefore: 9, rankAfter: 4 },
];
const search: SearchTraceInfo = {
  kind: "search", backend: "qdrant", query: "edit a post", source: "guides", mode: "hybrid+rerank", hits,
  diagnostics: {
    collections: ["docs__example"], retrievers: ["dense", "text", "codes"], prefetch: { dense: 40, text: 40, codes: 20 }, fusion: "rrf", candidates: 30, limit: 6,
    filters: { kinds: ["guide"], conversationFiles: false }, found: { docs: 30, files: 0 },
    embedder: { model: "example-embedder", dimensions: 1536, ok: true },
    reranker: { model: "example-reranker", ran: true, failed: false, topN: 12, floor: 0, dropped: 2 },
    timings: { embedMs: 300, searchMs: 120, rerankMs: 1400, totalMs: 1820 },
  },
};
const ep = (endpoint: string, startMs: number, durationMs: number, status: number, items?: number, attempts = 1): ApiEndpoint =>
  ({ endpoint, startMs, durationMs, status, attempts, outcome: status < 400 ? "ok" : "error", ...(items === undefined ? {} : { items }) });

/** Builds the script fresh each time, so every run is a new answer with its own trace. */
export function traceScript(): Step[] {
  const steps: Step[] = [];
  let clock = 0;
  let pending = 0;
  const push = (event: StreamEvent) => {
    steps.push({ wait: pending, event });
    pending = 0;
  };
  const pass = (ms: number) => {
    clock += ms;
    pending += ms;
  };
  const tracer = new Tracer(`demo-trace-${Date.now()}`, (span) => push({ type: "span", span: { ...span, measured: false } }), () => clock);

  const tool = (id: string, name: string, args: Record<string, unknown>) => {
    push({ type: "tool_start", id, name, args });
    return tracer.tool(id, name, args);
  };

  pass(400);
  tracer.question(15, 0);

  // Round 1: plan, search the documents and look up the user, at once.
  let round = tracer.round(0);
  pass(2200);
  tracer.roundDone(round, ["show_plan", "search_docs", "get_user"], { input: 7200, output: 60 });
  let s = tool("p", "show_plan", {});
  pass(200);
  push({ type: "tool_result", id: "p", ok: true, data: { steps: [
    { label: "Read about editing posts", tool: "search_docs" }, { label: "Look up the user", tool: "get_user" },
    { label: "List their posts", tool: "list_posts" }, { label: "Chart them", tool: "show_chart" },
  ] } });
  tracer.toolDone(s, "show_plan", { ok: true });

  s = tool("s", "search_docs", { query: search.query, source: "guides" });
  pass(1900);
  push({ type: "tool_result", id: "s", ok: true, data: { sources: hits.map((h) => ({ id: h.id, document: h.document, section: h.section, kind: "example" })) } });
  tracer.toolDone(s, "search_docs", { ok: true, trace: search });

  // The user lookup needed a retry.
  s = tool("u", "get_user", { user_id: 1 });
  pass(1500);
  push({ type: "tool_result", id: "u", ok: true, data: user });
  tracer.toolDone(s, "get_user", { ok: true, trace: { kind: "api", endpoints: [ep("GET /users/{id}", 10, 1400, 200, undefined, 2)], dropped: 0 } });

  // Round 2: list the posts. The API does not answer in time.
  round = tracer.round(1);
  pass(1600);
  tracer.roundDone(round, ["list_posts"], { input: 8100, output: 40 });
  s = tool("c1", "list_posts", { user_id: 1 });
  pass(3200);
  const failed = "The API did not answer in time. Try again in a moment.";
  push({ type: "tool_result", id: "c1", ok: false, error: failed });
  tracer.toolDone(s, "list_posts", { ok: false, error: failed, trace: { kind: "api", endpoints: [ep("GET /posts", 5, 3150, 504, undefined, 3)], dropped: 0 } });

  // Round 3: try again, and chart them.
  round = tracer.round(2);
  pass(1400);
  tracer.roundDone(round, ["list_posts", "show_chart"], { input: 8300, output: 70 });
  s = tool("c2", "list_posts", { user_id: 1 });
  pass(1100);
  push({ type: "tool_result", id: "c2", ok: true, data: posts });
  tracer.toolDone(s, "list_posts", { ok: true, trace: { kind: "api", endpoints: [ep("GET /posts", 5, 400, 200, 6), ep("GET /users/{id}", 5, 600, 200)], dropped: 0 } });
  s = tool("ch", "show_chart", { title: "Title length per post", source: "list_posts" });
  pass(500);
  push({ type: "tool_result", id: "ch", ok: true, data: {
    title: "Title length per post (simulation)", kind: "bar", unit: "",
    points: posts.posts.map((p) => ({ label: `Post ${p.id}`, value: 20 + p.id })),
    notes: ["Made-up numbers for the simulation."],
  } });
  tracer.toolDone(s, "show_chart", { ok: true });

  // Round 4: write the answer.
  round = tracer.round(3);
  pass(1500);
  tracer.roundDone(round, [], { input: 9000, output: 180 });
  pass(300);
  tracer.writing();
  const text =
    "**User 1 has written six posts.** The chart compares their titles.\n\n" +
    "The first list of posts timed out, so I asked again.\n\n" +
    "To edit a post, prepare the change and press Confirm [S1]. " +
    "This is a simulation with made-up data.";
  for (const delta of text.match(/\S+\s*/g) ?? []) {
    pass(70);
    push({ type: "text", delta });
  }
  pass(200);
  tracer.used(hits.map((h) => h.id), ["S1"]);
  tracer.finish("ok");
  push({ type: "done" });
  return steps;
}
