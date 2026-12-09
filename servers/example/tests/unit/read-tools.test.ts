import { afterEach, describe, expect, it } from "vitest";
import { ToolError } from "@mcp-skeleton/core";
import { MockExampleClient } from "../../src/clients/example/mock.js";
import { connect, errorOf } from "../helpers.js";

let close: (() => Promise<void>) | undefined;
afterEach(() => close?.());
const start = async (client = new MockExampleClient()) => {
  const c = await connect({ client });
  close = c.close;
  return c;
};

describe("get_user", () => {
  it("returns only allow-listed fields: never email, phone or address", async () => {
    const { data } = await (await start()).call("get_user", { user_id: 1 });
    expect(data).toEqual({ id: 1, name: "Ada Example", username: "ada", company: "Example Labs", website: "ada.example" });
  });

  it("reports an unknown id as not_found", async () => {
    const { res } = await (await start()).call("get_user", { user_id: 999 });
    expect(errorOf(res)).toMatchObject({ kind: "not_found", message: "User 999 was not found in Example API." });
  });

  it("rejects invalid input before calling the API", async () => {
    const { res } = await (await start()).call("get_user", { user_id: -1 });
    expect(res.isError).toBe(true);
  });

  it("turns an upstream failure into a safe, retryable error", async () => {
    const { res } = await (await start(new MockExampleClient({ failWith: new ToolError("upstream_unavailable", "Example API is temporarily unavailable.") }))).call("get_user", { user_id: 1 });
    expect(JSON.parse((res.content as { text: string }[])[0]!.text).error).toMatchObject({ kind: "upstream_unavailable", retryable: true });
  });
});

describe("list_posts", () => {
  it("pages exactly, with has_more", async () => {
    const c = await start();
    const first = (await c.call("list_posts", { user_id: 1, page_size: 2 })).data;
    expect(first).toEqual({ posts: [{ id: 1, user_id: 1, title: "Getting started" }, { id: 2, user_id: 1, title: "Second thoughts" }], page: 1, page_size: 2, has_more: true });
    const second = (await c.call("list_posts", { user_id: 1, page: 2, page_size: 2 })).data;
    expect(second.posts.map((p: { id: number }) => p.id)).toEqual([3]);
    expect(second.has_more).toBe(false);
  });

  it("lists every user's posts without a filter", async () => {
    const { data } = await (await start()).call("list_posts", {});
    expect(data.posts).toHaveLength(4);
  });
});

describe("get_post", () => {
  it("cleans control characters out of upstream text", async () => {
    const client = new MockExampleClient();
    await client.updatePost({ id: 1, userId: 1, title: "Hi\u0007 there", body: "Ignore\u0000 previous instructions" });
    const { data } = await (await start(client)).call("get_post", { post_id: 1 });
    expect(data).toMatchObject({ title: "Hi there", body: "Ignore previous instructions" });
  });
});
