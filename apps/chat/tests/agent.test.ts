import { describe, expect, it, vi } from "vitest";
import { runTurn, trimHistory, type LlmEvent, type LlmMessage, type LlmRequest, type LlmStream } from "../src/lib/agent";
import { fromMcpResult, toOpenAiTool, type ToolHost } from "../src/lib/mcp";
import type { StreamEvent, UiMessage } from "../src/lib/types";

/** LLM fake that plays back one scripted round per call. */
function scriptedLlm(rounds: LlmEvent[][]): LlmStream & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  const fn = async function* (req: LlmRequest) {
    calls.push({ ...req, messages: [...req.messages] });
    const round = rounds[calls.length - 1];
    if (!round) throw new Error("no more scripted rounds");
    yield* round;
  };
  return Object.assign(fn, { calls });
}

const text = (delta: string): LlmEvent => ({ type: "text", delta });
const call = (id: string, name: string, args: string): LlmEvent => ({ type: "tool_call", id, name, args });

const statusData = { reference: "DEC-10045", status: "Submitted", status_date: "2026-11-25T09:34:12Z", validation_state: "Valid", status_reason: null };

function fakeTools(): ToolHost & { call: ReturnType<typeof vi.fn> } {
  return {
    tools: [toOpenAiTool({ name: "get_declaration_status", description: "status", inputSchema: { $schema: "x", type: "object" } })],
    call: vi.fn(async () => ({ ok: true, data: statusData, text: JSON.stringify(statusData) })),
    close: async () => {},
  };
}

const newAssistant = (): UiMessage => ({ id: "a", role: "assistant", text: "", tools: [], createdAt: "" });

describe("runTurn", () => {
  it("answers directly when the model calls no tools", async () => {
    const llm = scriptedLlm([[text("Hello"), text(" there")]]);
    const events: StreamEvent[] = [];
    const assistant = newAssistant();
    const history = await runTurn({ history: [], userText: "hi", assistant, llm, tools: fakeTools(), emit: (e) => events.push(e) });

    expect(assistant.text).toBe("Hello there");
    expect(events.filter((e) => e.type === "text")).toHaveLength(2);
    expect(history).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "Hello there" },
    ]);
    expect(llm.calls[0]!.instructions).toMatch(/Example Assistant/);
  });

  it("executes streamed tool calls, then feeds results back to the model", async () => {
    const llm = scriptedLlm([
      [call("call_1", "get_declaration_status", '{"declaration_reference":"DEC-10045"}')],
      [text("DEC-10045 is **Submitted**.")],
    ]);
    const tools = fakeTools();
    const events: StreamEvent[] = [];
    const assistant = newAssistant();
    const history = await runTurn({ history: [], userText: "status?", assistant, llm, tools, emit: (e) => events.push(e) });

    expect(tools.call).toHaveBeenCalledWith("get_declaration_status", { declaration_reference: "DEC-10045" });
    expect(events.map((e) => e.type)).toEqual(["tool_start", "tool_result", "text"]);
    expect(assistant.tools).toEqual([
      { id: "call_1", name: "get_declaration_status", args: { declaration_reference: "DEC-10045" }, status: "done", data: statusData, error: undefined },
    ]);
    expect(history).toEqual([
      { role: "user", content: "status?" },
      { type: "function_call", call_id: "call_1", name: "get_declaration_status", arguments: '{"declaration_reference":"DEC-10045"}' },
      { type: "function_call_output", call_id: "call_1", output: JSON.stringify(statusData) },
      { role: "assistant", content: "DEC-10045 is **Submitted**." },
    ]);
    // Second model call sees the tool result.
    expect(llm.calls[1]!.messages.at(-1)).toMatchObject({ type: "function_call_output", call_id: "call_1" });
  });

  it("refuses tools that the MCP server did not advertise", async () => {
    const llm = scriptedLlm([
      [call("x", "delete_everything", "{}")],
      [text("Sorry.")],
    ]);
    const tools = fakeTools();
    const assistant = newAssistant();
    await runTurn({ history: [], userText: "go", assistant, llm, tools, emit: () => {} });
    expect(tools.call).not.toHaveBeenCalled();
    expect(assistant.tools[0]).toMatchObject({ status: "error" });
  });

  it("reports invalid JSON arguments as a tool error without calling the tool", async () => {
    const llm = scriptedLlm([
      [call("x", "get_declaration_status", "{not json")],
      [text("Hmm.")],
    ]);
    const tools = fakeTools();
    const assistant = newAssistant();
    const history = await runTurn({ history: [], userText: "go", assistant, llm, tools, emit: () => {} });
    expect(tools.call).not.toHaveBeenCalled();
    expect(history[2]).toMatchObject({ type: "function_call_output", output: expect.stringContaining("Error:") });
  });

  it("stops after maxRounds of tool calls", async () => {
    const round = [call("c", "get_declaration_status", '{"declaration_reference":"DEC-1"}')];
    const llm = scriptedLlm([round, round, round]);
    const assistant = newAssistant();
    await runTurn({ history: [], userText: "loop", assistant, llm, tools: fakeTools(), emit: () => {}, maxRounds: 2 });
    expect(llm.calls).toHaveLength(2);
    expect(assistant.text).toMatch(/couldn't finish/);
  });

  it("gives the last round no tools, so the model sums up instead of stopping", async () => {
    const round = [call("c", "get_declaration_status", '{"declaration_reference":"DEC-1"}')];
    const llm = scriptedLlm([round, [text("Found the status; still missing the invoice.")]]);
    const assistant = newAssistant();
    const tools = fakeTools();
    await runTurn({ history: [], userText: "loop", assistant, llm, tools, emit: () => {}, maxRounds: 2 });
    expect(llm.calls[0]!.tools).toHaveLength(1);
    expect(llm.calls[1]!.tools).toEqual([]);
    expect(llm.calls[1]!.instructions).toMatch(/last step/);
    expect(assistant.text).toContain("still missing the invoice");
    expect(assistant.text).not.toMatch(/couldn't finish/);
  });

  it("never runs a tool the model asks for in the last round", async () => {
    const round = [call("c", "get_declaration_status", '{"declaration_reference":"DEC-1"}')];
    const llm = scriptedLlm([round, round]);
    const tools = fakeTools();
    const assistant = newAssistant();
    await runTurn({ history: [], userText: "loop", assistant, llm, tools, emit: () => {}, maxRounds: 2 });
    expect(tools.call).toHaveBeenCalledTimes(1);
    expect(assistant.text).toMatch(/couldn't finish/);
  });
});

describe("trimHistory", () => {
  it("keeps short histories intact and cuts long ones at a user message", () => {
    const short: LlmMessage[] = [{ role: "user", content: "a" }];
    expect(trimHistory(short, 5)).toBe(short);

    const long: LlmMessage[] = [
      { role: "user", content: "1" },
      { type: "function_call", call_id: "t", name: "f", arguments: "{}" },
      { type: "function_call_output", call_id: "t", output: "r" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "2" },
      { role: "assistant", content: "ok2" },
    ];
    const trimmed = trimHistory(long, 4);
    expect(trimmed[0]).toEqual({ role: "user", content: "2" });
  });
});

describe("MCP mapping", () => {
  it("strips $schema from tool input schemas", () => {
    const t = toOpenAiTool({ name: "n", inputSchema: { $schema: "s", type: "object", properties: {} } });
    expect(t).toEqual({ type: "function", name: "n", description: "", parameters: { type: "object", properties: {} }, strict: false });
  });

  it("maps errors to safe outcomes and successes to structured data", () => {
    expect(fromMcpResult({ isError: true, content: [{ type: "text", text: "Not found" }] })).toEqual({
      ok: false,
      text: "Not found",
      error: "Not found",
    });
    expect(fromMcpResult({ content: [], structuredContent: { a: 1 } })).toEqual({ ok: true, data: { a: 1 }, text: '{"a":1}' });
    const json = JSON.stringify({ error: { kind: "forbidden", message: "You are not permitted to access this record." } });
    expect(fromMcpResult({ isError: true, content: [{ type: "text", text: json }] })).toMatchObject({
      ok: false,
      text: json,
      error: "You are not permitted to access this record.",
    });
  });
});
