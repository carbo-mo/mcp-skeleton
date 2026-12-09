import { describe, expect, it } from "vitest";
import { StreamTranslator } from "../src/events/from-stream";
import { DEMO_SCRIPT } from "../src/events/simulator";
import type { AppEvent } from "../src/events/types";
import { flowOf, NO_WORK, reduceWork, type Work } from "../src/experience/work/work";
import { citedIds, linkCitations, plainCitations, sourcesOf } from "../src/lib/citations";
import { settleMarkdown } from "../src/lib/markdown";
import type { ToolHost } from "../src/lib/mcp";
import { planProgress, SHOW_PLAN, type PlanTool } from "../src/lib/plan";
import { withPlan } from "../src/lib/plan-tool";
import { SEARCH_DOCS, withDocSearch } from "../src/lib/rag/tool";
import { withSources } from "../src/lib/source-tool";
import type { StreamEvent } from "../src/lib/types";

const plan = (...tools: string[]): PlanTool => ({ id: "p", name: SHOW_PLAN, status: "done", data: { steps: tools.map((tool) => ({ label: tool, tool })) } });
const call = (name: string, status: PlanTool["status"], id = name): PlanTool => ({ id, name, status });
const states = (tools: PlanTool[], end = false) => planProgress(tools, end).map((s) => s.status);
const host = (): ToolHost => ({
  tools: ["a", "b"].map((name) => ({ type: "function", name, description: "", parameters: {}, strict: false })),
  call: async () => ({ ok: true, text: "real" }), close: async () => {},
});

describe("plan progress", () => {
  it("follows the calls that really ran", () => {
    expect(states([plan("a", "b")])).toEqual(["pending", "pending"]);
    expect(states([plan("a", "b"), call("a", "running")])).toEqual(["active", "pending"]);
    expect(states([plan("a", "b"), call("a", "done"), call("b", "error")])).toEqual(["done", "failed"]);
  });
  it("uses one call per step, lets a retry repair a failure, ignores other calls", () => {
    expect(states([plan("a", "a"), call("a", "done", "1"), call("x", "done"), call("a", "running", "2")])).toEqual(["done", "active"]);
    expect(states([plan("a", "b"), call("a", "error", "1"), call("a", "done", "2")])).toEqual(["done", "pending"]);
  });
  it("never calls an unfinished step done", () => {
    expect(states([plan("a", "b"), call("a", "done")], true)).toEqual(["done", "skipped"]);
  });
  it("does not count calls made before the plan", () => {
    expect(states([call("a", "done"), plan("a", "b")])).toEqual(["pending", "pending"]);
  });
  it("is empty without a plan, or with a refused one", () => {
    expect(states([call("a", "done")])).toEqual([]);
    expect(states([{ ...plan("a", "b"), status: "error" }])).toEqual([]);
  });
});

describe("show_plan", () => {
  it("accepts known tools, refuses others, and passes real calls on", async () => {
    const h = withPlan(host());
    const step = (tool: string, label = "x") => ({ label, tool });
    expect((await h.call(SHOW_PLAN, { steps: [step("a"), step("b")] })).ok).toBe(true);
    for (const steps of [[step("a")], [step("a"), step("zzz")], [step("a"), step("a", "")], [step("a"), step(SHOW_PLAN)], "no"]) expect((await h.call(SHOW_PLAN, { steps })).ok).toBe(false);
    expect((await h.call("a", {})).text).toBe("real");
  });
});

describe("citations", () => {
  const src = sourcesOf({ sources: [{ id: "S1", document: "D", section: "A" }, { id: "S2", document: "D", section: "B" }, { document: "old" }, { id: "x" }] });
  it("counts only marks for passages that were found", () => {
    expect(src).toHaveLength(2);
    expect(citedIds("x [S2] y [S9] z [S1, S2]", src)).toEqual(["S2", "S1"]);
  });
  it("links known marks, drops unknown ones, leaves real links alone", () => {
    expect(linkCitations("a [S1] b [S9] [S2](https://x)", src)).toBe("a [S1](#source-S1) b  [S2](https://x)");
    expect(plainCitations("a [S1]", src)).toBe("a (D, A)");
  });
  it("hides a mark that is still arriving", () => {
    for (const t of ["fact [", "fact [S", "fact [S1", "fact [S1, S"]) expect(settleMarkdown(t, true)).toBe("fact ");
    expect(settleMarkdown("fact [S1]", true)).toBe("fact [S1]");
  });
  it("numbers passages on from earlier answers, and keeps their text off the screen", async () => {
    const t = withDocSearch(host(), { searchesFiles: false, search: async () => ({ mode: "keywords", hits: [{ document: "d", section: "s", text: "SECRET" }], unreadable: [] }) }, "c1", 5);
    const ids = [await t.call(SEARCH_DOCS, { query: "q" }), await t.call(SEARCH_DOCS, { query: "q" })].map((r) => sourcesOf(r.data)[0]!.id);
    expect(ids).toEqual(["S5", "S6"]);
  });
});

describe("work from a stream", () => {
  const play = (events: StreamEvent[], simulated = false) => {
    const t = new StreamTranslator("r");
    const snaps: Work[] = [];
    const feed = (w: Work, e: AppEvent) => reduceWork(w, { ...e, at: 0, simulated });
    let w = feed(NO_WORK, { type: "llm.request.start", requestId: "r" });
    for (const s of events) {
      for (const e of t.translate(s)) w = feed(w, e);
      snaps.push(w);
    }
    return { w, snaps };
  };
  it("shows the demo's plan, calls and used passage, marked as simulated", () => {
    const { w, snaps } = play(DEMO_SCRIPT.map((s) => s.event), true);
    expect(w.steps.map((s) => s.status)).toEqual(["done", "done", "done"]);
    expect(w.passages.map((p) => [p.id, p.used])).toEqual([["S1", true]]);
    expect(w.calls.map((c) => c.status)).toEqual(["done", "done", "done"]);
    expect([w.simulated, w.running]).toEqual([true, false]);
    expect(snaps.some((s) => flowOf(s).docs) && snaps.some((s) => flowOf(s).api)).toBe(true);
    expect(flowOf(w)).toEqual({ ai: false, docs: false, api: false });
  });
  it("a stopped answer leaves nothing running", () => {
    const { w } = play([
      { type: "tool_start", id: "p", name: SHOW_PLAN, args: {} },
      { type: "tool_result", id: "p", ok: true, data: { steps: [{ label: "1", tool: "a" }, { label: "2", tool: "b" }] } },
      { type: "tool_start", id: "1", name: "a", args: {} },
      { type: "error", message: "Stopped." },
    ]);
    expect(w.steps.map((s) => s.status)).toEqual(["failed", "skipped"]);
    expect(w.calls[0]!.status).toBe("error");
  });
  it("a refused plan or chart is not a failed lookup", () => {
    const t = new StreamTranslator("r");
    for (const name of [SHOW_PLAN, "show_chart"]) {
      t.translate({ type: "tool_start", id: name, name, args: {} });
      expect(t.translate({ type: "tool_result", id: name, ok: false })).toEqual([]);
    }
  });
  it("never keeps the code that confirms a change, and clears for another chat", () => {
    const { w } = play([
      { type: "tool_start", id: "1", name: "prepare_post_update", args: {} },
      { type: "tool_result", id: "1", ok: true, data: { change_id: "SECRET" } },
    ]);
    expect(JSON.stringify(w)).not.toMatch(/SECRET/);
    expect(reduceWork(w, { type: "chat.reset", at: 0, simulated: false })).toEqual(NO_WORK);
  });
});

describe("open_source", () => {
  it("opens only sources found in this chat, earlier or now", async () => {
    const earlier = [{ id: "1", name: "search_docs", args: {}, status: "done" as const, data: { sources: [{ id: "S1", document: "D", section: "A" }] } }];
    const docs = withDocSearch(host(), { searchesFiles: false, search: async () => ({ mode: "keywords", hits: [{ document: "d", section: "s", text: "t" }], unreadable: [] }) }, "c1", 2);
    const h = withSources(docs, earlier);
    expect((await h.call("open_source", { id: "s1" })).data).toEqual({ id: "S1" });
    expect((await h.call("open_source", { id: "S2" })).ok).toBe(false);
    await h.call(SEARCH_DOCS, { query: "q" });
    expect((await h.call("open_source", { id: "S2" })).ok).toBe(true);
    expect((await h.call("open_source", {})).ok).toBe(false);
  });
});
