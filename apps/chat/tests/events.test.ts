import { describe, expect, it, vi } from "vitest";
import { EventBus } from "../src/events/bus";
import { describeEvent } from "../src/events/describe";
import { StreamTranslator } from "../src/events/from-stream";
import { DEMO_SCRIPT, playScript } from "../src/events/simulator";
import type { AppEvent, Stamped } from "../src/events/types";
import { matchCommands } from "../src/components/CommandPalette";

describe("EventBus", () => {
  it("delivers, unsubscribes and survives a broken listener", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const bus = new EventBus(() => 5);
    const seen: Stamped[] = [];
    bus.subscribe(() => { throw new Error("x"); });
    const off = bus.subscribe((e) => seen.push(e));
    bus.emit({ type: "user.typing", active: true }, true);
    off();
    bus.emit({ type: "user.typing", active: false });
    expect(seen).toEqual([{ type: "user.typing", active: true, at: 5, simulated: true }]);
    log.mockRestore();
  });
});

describe("StreamTranslator", () => {
  it("maps lookups, documents, errors and confirmations", () => {
    const t = new StreamTranslator("r");
    const types = (xs: AppEvent[]) => xs.map((x) => x.type);
    expect(types(t.translate({ type: "tool_start", id: "1", name: "search_docs", args: {} }))).toEqual(["rag.query.start"]);
    expect(t.translate({ type: "tool_result", id: "1", ok: true, data: { sources: [{ id: "S1", document: "D", section: "S" }] } })[0]).toMatchObject({ type: "rag.chunks", chunks: [{ title: "D: S" }] });
    t.translate({ type: "tool_start", id: "2", name: "prepare_post_update", args: {} });
    expect(types(t.translate({ type: "tool_result", id: "2", ok: true, data: {} }))).toEqual(["mcp.call.success", "confirm.needed"]);
    t.translate({ type: "tool_start", id: "3", name: "get_declaration", args: {} });
    expect(types(t.translate({ type: "tool_result", id: "3", ok: false }))).toEqual(["mcp.call.error"]);
  });
  it("reports the end once, and Stop is not an error", () => {
    const t = new StreamTranslator("r");
    expect(t.translate({ type: "error", message: "Stopped." })).toEqual([{ type: "llm.request.end", requestId: "r", outcome: "stopped" }]);
    expect(t.end("error")).toEqual([]);
  });
});

describe("event viewer text", () => {
  it("never shows results or search text", () => {
    const at = { at: 0, simulated: false };
    const all: Stamped[] = [
      { type: "mcp.call.success", callId: "1", tool: "get_post", result: { secret: "SECRET" }, ...at },
      { type: "rag.chunks", requestId: "r", callId: "1", chunks: [{ id: "1", title: "SECRET" }], ...at },
      { type: "mcp.call.start", callId: "1", tool: "t", args: { a: "SECRET" }, ...at },
      { type: "plan.created", steps: [{ id: "1", label: "SECRET", tool: "t" }], ...at },
    ];
    expect(all.map(describeEvent).join()).not.toMatch(/SECRET/);
  });
});

describe("simulator", () => {
  it("plays to the end, every lookup finishes, and it never prepares a change", async () => {
    const out: string[] = [];
    await playScript(DEMO_SCRIPT, (e) => out.push(e.type), new AbortController().signal, 10_000);
    expect(out.at(-1)).toBe("done");
    expect(out.filter((t) => t === "tool_start")).toHaveLength(out.filter((t) => t === "tool_result").length);
    expect(JSON.stringify(DEMO_SCRIPT)).not.toMatch(/prepare_|change_id/);
  });
  it("stops when asked", async () => {
    const c = new AbortController();
    const out: string[] = [];
    await playScript(DEMO_SCRIPT, (e) => { out.push(e.type); c.abort(); }, c.signal, 10_000);
    expect(out).toHaveLength(1);
  });
});

describe("quick actions", () => {
  it("matches words in any order", () => {
    const c = (label: string) => ({ id: label, group: "Payments", label, run: () => {} });
    expect(matchCommands([c("Which are overdue?"), c("Other")], "overdue pay").map((x) => x.label)).toEqual(["Which are overdue?"]);
  });
});
