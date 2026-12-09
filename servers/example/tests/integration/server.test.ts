import { afterEach, describe, expect, it } from "vitest";
import { connect } from "../helpers.js";
import { Pending } from "../../src/tools/pending-changes.js";

describe("MCP server — discovery", () => {
  let close: () => Promise<void>;
  afterEach(() => close?.());

  it("publishes the read-only tool catalogue by default", async () => {
    const c = await connect();
    close = c.close;
    const { tools } = await c.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_post", "get_user", "list_posts"]);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.description?.length, t.name).toBeGreaterThan(80);
      expect(t.outputSchema, t.name).toBeDefined();
      // Some model APIs reject the whole request if any input pattern uses Unicode property escapes.
      expect(JSON.stringify(t.inputSchema), t.name).not.toMatch(/\\p\{/i);
    }
  });

  it("adds the write pair only when writes are on", async () => {
    const c = await connect({ writes: { pending: new Pending(), key: "k".repeat(40) } });
    close = c.close;
    const names = (await c.client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["prepare_post_update", "apply_post_update"]));
    expect(c.client.getInstructions()).toMatch(/a person must confirm/);
  });

  it("exposes server instructions", async () => {
    const c = await connect();
    close = c.close;
    expect(c.client.getInstructions()).toMatch(/cannot create, change or delete/);
    expect(c.client.getInstructions()).toMatch(/numeric id/);
  });

  it("answers a lookup end-to-end and audits it without the arguments", async () => {
    const c = await connect();
    close = c.close;
    const { data } = await c.call("get_post", { post_id: 4 });
    expect(data).toEqual({ id: 4, user_id: 2, title: "Hello from Ben", body: "Ben's only post." });
    expect(c.audit.events).toHaveLength(1);
    expect(c.audit.events[0]).toMatchObject({ server: "example", tool: "get_post", outcome: "ok" });
    expect(JSON.stringify(c.audit.events[0])).not.toContain("Ben");
  });

  it("records the endpoint templates a tool used in _meta, never the values", async () => {
    const c = await connect();
    close = c.close;
    const { res } = await c.call("get_user", { user_id: 2 });
    const trace = res._meta?.["mcp/trace"] as { endpoints: { endpoint: string; status: number | null }[] };
    expect(trace.endpoints).toEqual([expect.objectContaining({ endpoint: "GET /users/{id}", status: null })]); // mock: no HTTP
  });
});
