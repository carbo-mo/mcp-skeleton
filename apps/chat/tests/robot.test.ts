import { describe, expect, it } from "vitest";
import { capable } from "../src/experience/mode";
import { QUIET, reduce, stateOf } from "../src/experience/robot/machine";
import { countsAsSample, nextQuality, pixelRatio, raiseQuality } from "../src/experience/scene/quality";
import { StreamTranslator } from "../src/events/from-stream";
import { DEMO_SCRIPT } from "../src/events/simulator";
import type { AppEvent } from "../src/events/types";

const run = (events: AppEvent[], at = 0) => events.reduce((a, e) => reduce(a, { ...e, at, simulated: false }), QUIET);
const start: AppEvent = { type: "llm.request.start", requestId: "r" };
const end = (outcome: "done" | "error" | "stopped" = "done"): AppEvent => ({ type: "llm.request.end", requestId: "r", outcome });
const call: AppEvent = { type: "mcp.call.start", callId: "1", tool: "t" };
const ok: AppEvent = { type: "mcp.call.success", callId: "1", tool: "t", result: {} };

describe("robot states", () => {
  it.each<[string, AppEvent[], string]>([
    ["nothing", [], "idle"],
    ["typing", [{ type: "user.typing", active: true }], "listening"],
    ["asked", [start], "thinking"],
    ["searching", [start, { type: "rag.query.start", requestId: "r", callId: "s" }], "retrieving"],
    ["lookup", [start, call], "calling_tool"],
    ["two lookups, one done", [start, call, { ...call, callId: "2" }, ok], "calling_tool"],
    ["back to thinking", [start, call, ok], "thinking"],
    ["text", [start, { type: "llm.token", requestId: "r", chars: 1 }], "streaming"],
    ["worked", [start, call, ok, end()], "success"],
    ["plain answer", [start, end()], "idle"],
    ["failed lookup", [start, call, { type: "mcp.call.error", callId: "1", tool: "t" }], "error"],
    ["failed answer", [start, end("error")], "error"],
    ["stopped", [start, call, end("stopped")], "idle"],
    ["waiting for a person", [start, call, ok, { type: "confirm.needed", callId: "1" }, end()], "needs_input"],
    ["saved", [{ type: "confirm.needed", callId: "1" }, { type: "confirm.done", outcome: "saved" }], "success"],
    ["cancelled", [{ type: "confirm.needed", callId: "1" }, { type: "confirm.done", outcome: "cancelled" }], "idle"],
    ["another request's end", [start, { ...end(), requestId: "old" } as AppEvent], "thinking"],
  ])("%s", (_n, events, state) => expect(stateOf(run(events), 1)).toBe(state));

  it("calms down by itself", () => {
    const a = run([start, call, ok, end()]);
    expect(stateOf(a, 60_000)).toBe("idle");
  });
  it("a failed lookup is never followed by a happy face", () => {
    const a = run([start, call, { type: "mcp.call.error", callId: "1", tool: "t" }, ok, { type: "llm.token", requestId: "r", chars: 1 }, end()]);
    expect(stateOf(a, 1)).not.toBe("success");
  });
  it("the demo shows the main states in order", () => {
    const t = new StreamTranslator("r");
    let a = reduce(QUIET, { ...start, at: 0, simulated: true });
    const seen = new Set([stateOf(a, 1)]);
    for (const s of DEMO_SCRIPT) for (const e of t.translate(s.event)) {
      a = reduce(a, { ...e, at: 0, simulated: true });
      seen.add(stateOf(a, 1));
    }
    expect([...seen]).toEqual(["thinking", "guiding", "retrieving", "calling_tool", "streaming", "success"]);
  });
});

describe("choosing and lowering quality", () => {
  const pc = { webgl: true, renderer: "NVIDIA", cores: 8, memory: 8, width: 1400, reducedMotion: false };
  it("starts 3D only on capable devices", () => {
    expect(capable(pc)).toBe(true);
    for (const bad of [{ webgl: false }, { renderer: "Google SwiftShader" }, { cores: 2 }, { memory: 2 }, { width: 600 }, { reducedMotion: true }]) expect(capable({ ...pc, ...bad })).toBe(false);
  });
  it("steps down one level at a time, then switches off", () => {
    expect([nextQuality("full", 16), nextQuality("full", 100), nextQuality("lite", 40), nextQuality("low", 50), nextQuality("low", 100)]).toEqual(["full", "lite", "low", "low", "off"]);
  });
  it("steps back up only when frames are well under the step-down line", () => {
    expect([raiseQuality("low", 16), raiseQuality("low", 25), raiseQuality("lite", 12), raiseQuality("lite", 18), raiseQuality("full", 5)]).toEqual(["lite", "low", "full", "lite", "full"]);
  });
  it("never judges the device by a background tab or a single hitch", () => {
    expect(countsAsSample(0.016, false, true)).toBe(true);
    expect(countsAsSample(0.016, true, true)).toBe(false);
    expect(countsAsSample(0.016, false, false)).toBe(false);
    expect(countsAsSample(0.5, false, true)).toBe(false);
  });
  it("keeps at least the screen's own pixels at every quality", () => {
    expect([pixelRatio("full", 2), pixelRatio("lite", 2), pixelRatio("low", 2)]).toEqual([2, 1.5, 1]);
    expect([pixelRatio("full", 1), pixelRatio("low", 1), pixelRatio("full", 3), pixelRatio("low", 0)]).toEqual([1, 1, 2, 1]);
  });
});
