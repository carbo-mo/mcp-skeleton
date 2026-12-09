import { beforeEach, describe, expect, it, vi } from "vitest";

const callInternal = vi.fn(async () => ({ ok: true, text: "ok" }));
vi.mock("@/lib/mcp", () => ({
  connectMcp: vi.fn(async () => ({
    tools: [{ name: "prepare_post_update" }, { name: "get_post" }],
    internalTools: ["apply_post_update", "apply_orphan"],
    callInternal,
    close: async () => {},
  })),
}));

const { applyPrepared } = await import("@/lib/confirm");
const ID = "283e3ee2-229f-4b67-8687-1a7bf31b053e";

describe("applyPrepared", () => {
  beforeEach(() => callInternal.mockClear());

  it("sends the write key to a listed apply tool with a prepare partner", async () => {
    expect((await applyPrepared("http://x/mcp", "apply_post_update", ID, "k")).ok).toBe(true);
    expect(callInternal).toHaveBeenCalledWith("apply_post_update", { change_id: ID, write_key: "k" });
  });

  it.each(["apply_unknown", "apply_orphan"])("never sends the key to %s (not listed, or no prepare_* partner)", async (tool) => {
    expect((await applyPrepared("http://x/mcp", tool, ID, "k")).ok).toBe(false);
    expect(callInternal).not.toHaveBeenCalled();
  });
});
