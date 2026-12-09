import { describe, expect, it } from "vitest";
import { runTurn, systemPrompt, type LlmEvent, type LlmRequest } from "../src/lib/agent";
import type { ToolHost } from "../src/lib/mcp";
import { withReplies } from "../src/lib/reply-tools";
import type { UiMessage } from "../src/lib/types";

const base: ToolHost = {
  tools: [{ type: "function", name: "get_work_summary", description: "", parameters: { type: "object" }, strict: false }],
  call: async () => ({ ok: true, data: { n: 1 }, text: "{}" }),
  close: async () => {},
};

function play(rounds: LlmEvent[][]) {
  const calls: LlmRequest[] = [];
  const llm = async function* (req: LlmRequest) {
    calls.push(req);
    const r = rounds[calls.length - 1];
    if (!r) throw new Error("no more rounds");
    yield* r;
  };
  return { llm, calls };
}

const msg = (): UiMessage => ({ id: "a", role: "assistant", text: "", tools: [], createdAt: "" });
const next = JSON.stringify({ suggestions: [{ label: "Show the 3 newest posts", ask: "Which posts did user 2 write last?", kind: "dig" }] });

describe("reply buttons", () => {
  it("end the answer without another model round", async () => {
    const { llm, calls } = play([
      [{ type: "tool_call", id: "c1", name: "get_work_summary", args: "{}" }],
      [{ type: "text", delta: "3 are overdue." }, { type: "tool_call", id: "c2", name: "suggest_next", args: next }],
    ]);
    const assistant = msg();
    await runTurn({ history: [], userText: "today?", assistant, llm, tools: withReplies(base), emit: () => {} });
    expect(calls).toHaveLength(2);
    expect(assistant.tools.at(-1)).toMatchObject({ name: "suggest_next", status: "done", data: { suggestions: [{ kind: "dig" }] } });
    expect(calls[0]!.instructions).toContain("call ask_choice with ONE question");
  });

  it("let the model try again when the buttons were not valid", async () => {
    const { llm, calls } = play([
      [{ type: "tool_call", id: "c1", name: "suggest_next", args: JSON.stringify({ suggestions: [{ label: "x".repeat(80), ask: "q?", kind: "dig" }] }) }],
      [{ type: "text", delta: "Done." }],
    ]);
    await runTurn({ history: [], userText: "hi", assistant: msg(), llm, tools: withReplies(base), emit: () => {} });
    expect(calls).toHaveLength(2);
  });

  it("validate choices and default to allowing another answer", async () => {
    const host = withReplies(base);
    const ok = await host.call("ask_choice", { question: "Which invoice?", options: [{ label: "202413922", detail: "EUR 12,146", reply: "Use invoice 202413922" }, { label: "202413923", reply: "Use invoice 202413923" }] });
    expect(ok).toMatchObject({ ok: true, data: { other: true } });
    expect((await host.call("ask_choice", { question: "Which?", options: [{ label: "only one", reply: "x" }] })).ok).toBe(false);
    expect((await host.call("suggest_next", { suggestions: [{ label: "Chart owed", ask: "Chart it", kind: "weird" }] })).data).toMatchObject({ suggestions: [{ kind: "dig" }] });
  });

  it("are only described to the model when the tools exist", () => {
    expect(systemPrompt(new Date(), false, false, false, false)).not.toContain("suggest_next");
  });
});
