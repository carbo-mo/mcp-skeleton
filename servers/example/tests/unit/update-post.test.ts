import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolError } from "@mcp-skeleton/core";
import { MockExampleClient } from "../../src/clients/example/mock.js";
import { Pending } from "../../src/tools/pending-changes.js";
import { connect, errorOf } from "../helpers.js";

const KEY = "k".repeat(40);
let close: (() => Promise<void>) | undefined;
afterEach(() => close?.());

// Spy on client methods before start(): the server binds them when it is created.
async function start(client = new MockExampleClient(), pending = new Pending()) {
  const save = vi.spyOn(client, "updatePost");
  const c = await connect({ client, writes: { pending, key: KEY } });
  close = c.close;
  const prepare = (changes: Record<string, string> = { title: "New title" }) => c.call("prepare_post_update", { post_id: 1, changes });
  const apply = (change_id: string, write_key = KEY) => c.call("apply_post_update", { change_id, write_key });
  return { ...c, client, save, prepare, apply };
}

describe("prepare_post_update / apply_post_update", () => {
  it("prepare saves nothing and shows before and after", async () => {
    const s = await start();
    const { data } = await s.prepare();
    expect(data.changes).toEqual([{ field: "title", label: "Title", before: "Getting started", after: "New title" }]);
    expect(data.note).toMatch(/Nothing has been saved/);
    expect(s.save).not.toHaveBeenCalled();
  });

  it("refuses a change that changes nothing, and unknown fields", async () => {
    const s = await start();
    expect(errorOf((await s.prepare({ title: "Getting started" })).res).kind).toBe("invalid_input");
    expect((await s.prepare({ user_id: "2" } as never)).res.isError).toBe(true);
  });

  it("applies once, only with the key, sends the whole record and reads it back", async () => {
    const s = await start();
    const { data } = await s.prepare();
    expect(errorOf((await s.apply(data.change_id, "guess")).res).kind).toBe("forbidden");
    const done = (await s.apply(data.change_id)).data;
    expect(done).toMatchObject({ result: "saved", post_id: 1, other_changed_fields: [] });
    expect(done.changes[0]).toMatchObject({ before: "Getting started", after: "New title" });
    expect(s.save.mock.calls).toEqual([[{ id: 1, userId: 1, title: "New title", body: "First post by Ada." }]]);
    expect(errorOf((await s.apply(data.change_id)).res).kind).toBe("not_found");
  });

  it("refuses when the post changed after it was shown", async () => {
    const s = await start();
    const { data } = await s.prepare();
    await s.client.updatePost({ id: 1, userId: 1, title: "Someone else", body: "First post by Ada." });
    expect(errorOf((await s.apply(data.change_id)).res).kind).toBe("conflict");
  });

  it("never calls an ignored or lost write a success", async () => {
    const ignored = await start(new MockExampleClient({ ignoreWrites: true }));
    expect((await ignored.apply((await ignored.prepare()).data.change_id)).data.result).toBe("not_saved");
    await close?.();

    const lost = await start();
    lost.save.mockRejectedValueOnce(new ToolError("upstream_unavailable", "x"));
    expect((await lost.apply((await lost.prepare()).data.change_id)).data.result).toBe("unknown");
  });

  it("an apply_* tool cannot use a change prepared for another kind", async () => {
    const pending = new Pending();
    const s = await start(undefined, pending);
    const other = pending.add({ kind: "api_request", data: {} });
    expect(errorOf((await s.apply(other.id)).res).kind).toBe("not_found");
    expect(pending.take(other.id)).toBeDefined(); // still there for its own tool
  });
});
