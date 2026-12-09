import { describe, expect, it } from "vitest";
import { StreamTranslator } from "../src/events/from-stream";
import { DEMOS, TOUR_SCRIPT } from "../src/events/simulator";
import { cueFor, type Heard } from "../src/experience/audio/cues";
import { NO_WORK, reduceWork } from "../src/experience/work/work";

const heard = (state: Heard["state"]): Heard => ({ state });

describe("sounds", () => {
  it("follow real changes only", () => {
    expect(cueFor(heard("idle"), heard("idle"))).toBeNull();
    expect(cueFor(heard("idle"), heard("thinking"))).toBe("send");
    expect(cueFor(heard("calling_tool"), heard("thinking"))).toBeNull();
    expect(cueFor(heard("thinking"), heard("calling_tool"))).toBe("lookup");
    expect(cueFor(heard("thinking"), heard("error"))).toBe("problem");
    expect(cueFor(heard("idle"), heard("needs_input"))).toBe("attention");
    expect(cueFor(heard("streaming"), heard("success"))).toBe("done");
  });
});

describe("the tour demo", () => {
  it("lasts about half a minute", () => {
    const ms = TOUR_SCRIPT.reduce((n, s) => n + s.wait, 0);
    expect(ms).toBeGreaterThan(25_000);
    expect(ms).toBeLessThan(65_000);
  });
  it("finishes its plan and leaves nothing running", () => {
    const t = new StreamTranslator("r");
    let w = reduceWork(NO_WORK, { type: "llm.request.start", requestId: "r", at: 0, simulated: true });
    for (const s of TOUR_SCRIPT) for (const e of t.translate(s.event)) w = reduceWork(w, { ...e, at: 0, simulated: true });
    expect(w.steps.map((s) => s.status)).toEqual(Array(4).fill("done"));
    expect(w.running).toBe(false);
  });
  it("no demo prepares a change", () => {
    expect(JSON.stringify(DEMOS)).not.toMatch(/prepare_|change_id/);
  });
});
