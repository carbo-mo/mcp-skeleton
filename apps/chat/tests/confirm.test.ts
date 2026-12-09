import { describe, expect, it } from "vitest";
import { writeKey } from "../src/lib/confirm";
import { forAssistant } from "../src/lib/mcp";
import { applyToolFor, needsPerson } from "../src/lib/prepared";
import { localDate, localDateTime, systemPrompt } from "../src/lib/agent";

describe("confirming updates", () => {
  it("never offers an apply tool to the assistant", () => {
    expect(forAssistant([{ name: "get_post" }, { name: "prepare_post_update" }, { name: "apply_post_update" }, { name: "apply_api_request" }]).map((t) => t.name)).toEqual(["get_post", "prepare_post_update"]);
  });

  it("pairs every prepare_ tool with its apply_ twin", () => {
    expect(needsPerson("prepare_post_update")).toBe(true);
    expect(needsPerson("get_post")).toBe(false);
    expect(applyToolFor("prepare_post_update")).toBe("apply_post_update");
  });

  it("needs a long write key, and only mentions updates when they are on", () => {
    expect(writeKey({ WRITE_KEY: "short" })).toBeUndefined();
    expect(writeKey({ WRITE_KEY: "k".repeat(32) })).toBe("k".repeat(32));
    expect(systemPrompt(new Date(), false)).toMatch(/You are read-only/);
    expect(systemPrompt(new Date(), true)).toMatch(/saves nothing/);
    expect(systemPrompt(new Date(), true, true)).toMatch(/prepare_api_request/);
  });
});

describe("the assistant's clock", () => {
  it("gives the current date and time in the configured time zone, so it never has to ask", () => {
    const now = new Date("2026-12-09T07:05:30Z");
    expect(localDate(now, "Africa/Johannesburg")).toBe("2026-12-09");
    expect(localDateTime(now, "Africa/Johannesburg")).toBe("2026-12-09T09:05:00+02:00");
    expect(localDateTime(now, "UTC")).toBe("2026-12-09T07:05:00+00:00");
    // Late UTC evening is already the next day further east.
    expect(localDate(new Date("2026-12-09T22:30:00Z"), "Africa/Johannesburg")).toBe("2026-12-10");
    const prompt = systemPrompt(now, true, true);
    expect(prompt).toContain("Today is 2026-12-09");
    expect(prompt).toMatch(/never ask the person for it/);
  });

  it("tells the assistant to keep the values and parts the person asked for", () => {
    expect(systemPrompt(new Date(), true, true)).toMatch(/Keep what the person asked for/);
  });
});
