import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpClient, StaticTokenProvider, ToolError } from "@mcp-skeleton/core";
import { buildRequest, parseSpec } from "../../src/clients/openapi-spec.js";
import { MockExampleClient } from "../../src/clients/example/mock.js";
import { loadServerConfig } from "../../src/config.js";
import { Pending } from "../../src/tools/pending-changes.js";
import { connect, errorOf } from "../helpers.js";

const KEY = "k".repeat(40);
const P = (...names: string[]) => names.map((name) => ({ name, in: "path" }));
const body = { content: { "application/json": { schema: { $ref: "#/components/schemas/Post" } } } };
const spec = parseSpec(
  {
    paths: {
      "/posts/{id}": { get: { parameters: P("id") }, put: { parameters: P("id"), requestBody: body }, delete: { parameters: P("id") } },
      "/posts": { get: { parameters: [{ name: "userId", in: "query" }] }, post: { requestBody: body } },
      "/inbox/next": { get: {} },
    },
    components: { schemas: { Post: { properties: { title: { type: "string" }, replies: { items: { $ref: "#/components/schemas/Post" } } } } } },
  },
  new Set(["/inbox/next"]),
);
const POST_ID = "POST /posts";
let close: (() => Promise<void>) | undefined;
afterEach(() => close?.());

async function start(opts: { off?: boolean } = {}) {
  const client = new MockExampleClient();
  const send = vi.spyOn(client, "sendRequest");
  const c = await connect({ client, writes: { pending: new Pending(), key: KEY }, full: opts.off ? undefined : { spec } });
  close = c.close;
  const prepare = () => c.call("prepare_api_request", { request_id: POST_ID, body_json: '{"title":"1"}' });
  return { ...c, send, prepare };
}

describe("every API request (full access)", () => {
  it("is absent unless switched on, which needs writes and a spec", async () => {
    const { client } = await start({ off: true });
    expect((await client.listTools()).tools.filter((t) => t.name.includes("api_"))).toEqual([]);
    expect(() => loadServerConfig({ API_FULL_ACCESS: "on" } as never)).toThrow(/API_WRITES/);
    expect(() => loadServerConfig({ API_FULL_ACCESS: "on", API_WRITES: "on", WRITE_KEY: KEY } as never)).toThrow(/API_SPEC_PATH/);
  });

  it("refuses to start when API_CONFIRM_GETS names a GET that is not in the spec", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { buildServer } = await import("../../src/bootstrap.js");
    const file = join(mkdtempSync(join(tmpdir(), "spec-")), "openapi.json");
    writeFileSync(file, JSON.stringify({ paths: { "/inbox/next": { get: {} } } }));
    const env = { API_WRITES: "on", WRITE_KEY: KEY, API_FULL_ACCESS: "on", API_SPEC_PATH: file, API_CONFIRM_GETS: "/inbox/next/" };
    expect(() => buildServer(loadServerConfig(env as never), new MockExampleClient())).toThrow(/not in the spec: \/inbox\/next\//);
  });

  it("lists requests and shows a body, even one that contains itself", async () => {
    const s = await start();
    expect((await s.call("list_api_requests", {})).data.requests).toHaveLength(6);
    expect((await s.call("list_api_requests", { request_id: POST_ID })).data.details.body).toContain('"title":"string"');
  });

  it("sends a reading GET straight away, but every write and each listed GET needs Confirm", async () => {
    const s = await start();
    expect((await s.call("send_api_get", { request_id: "GET /posts/{id}", params: [{ name: "id", value: "a b" }] })).data.outcome).toBe("ok");
    expect(s.send.mock.calls[0]![0].path).toBe("/posts/a%20b");
    expect(spec.requests.filter((r) => r.needsConfirm).map((r) => r.id).sort()).toEqual(["DELETE /posts/{id}", "GET /inbox/next", "POST /posts", "PUT /posts/{id}"]);
    for (const id of ["GET /inbox/next", POST_ID]) expect(errorOf((await s.call("send_api_get", { request_id: id })).res).kind).toBe("invalid_input");
    expect(s.send).toHaveBeenCalledTimes(1);
  });

  it("prepare sends nothing; confirm sends exactly what was shown, once, and only with the key", async () => {
    const s = await start();
    const { data } = await s.prepare();
    expect(s.send).not.toHaveBeenCalled();
    expect(JSON.parse(data.body)).toEqual({ title: "1" });
    expect(errorOf((await s.call("apply_api_request", { change_id: data.change_id, write_key: "guess" })).res).kind).toBe("forbidden");
    expect((await s.call("apply_api_request", { change_id: data.change_id, write_key: KEY })).data.outcome).toBe("ok");
    expect(errorOf((await s.call("apply_api_request", { change_id: data.change_id, write_key: KEY })).res).kind).toBe("not_found");
    expect(s.send.mock.calls).toEqual([[{ method: "POST", path: "/posts", query: {}, body: { title: "1" }, endpoint: POST_ID }]]);
  });

  it("never calls a refusal or a lost answer a success", async () => {
    const s = await start();
    const cases: [string, () => Promise<{ status: number; body: unknown }>][] = [
      ["refused", async () => ({ status: 400, body: { message: "bad" } })],
      ["refused", async () => ({ status: 200, body: { success: false } })],
      ["unknown", async () => ({ status: 500, body: "" })],
      ["unknown", async () => Promise.reject(new ToolError("upstream_unavailable", "x"))],
    ];
    for (const [outcome, how] of cases) {
      s.send.mockImplementationOnce(how);
      const { data } = await s.prepare();
      expect((await s.call("apply_api_request", { change_id: data.change_id, write_key: KEY })).data.outcome).toBe(outcome);
    }
    expect(s.send).toHaveBeenCalledTimes(4);
  });

  it.each(["..", ".", "a/b", "a\\b", "posts", "inbox", ""])("refuses %j as a path value", (value) => {
    expect(() => buildRequest(spec, "GET /posts/{id}", [{ name: "id", value }])).toThrow();
  });

  it("reads path-level and $ref parameters and inline JSON bodies with any JSON content type", () => {
    const s = parseSpec({
      paths: {
        "/items/{id}": {
          parameters: [{ $ref: "#/components/parameters/Id" }],
          patch: { requestBody: { content: { "application/json; charset=utf-8": { schema: { type: "object", properties: { name: { type: "string" } } } } } } },
          get: { parameters: [{ name: "expand", in: "query" }] },
        },
      },
      components: { parameters: { Id: { name: "id", in: "path", required: true } } },
    });
    const patch = s.requests.find((r) => r.id === "PATCH /items/{id}")!;
    expect(patch.params).toEqual([{ name: "id", in: "path", required: true }]);
    expect(patch.body).toBeDefined();
    expect(buildRequest(s, "GET /items/{id}", [{ name: "id", value: "7" }, { name: "expand", value: "all" }])).toMatchObject({ path: "/items/7", query: { expand: "all" } });
    expect(() => buildRequest(s, "GET /items/{id}", [])).toThrow(/required/);
  });

  it("sends a write only once, even when it fails", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 503 }));
    const http = new HttpClient({ baseUrl: "https://x.example/i", tokenProvider: new StaticTokenProvider("t"), upstreamName: "D", fetchImpl });
    expect(await http.sendOnce("POST", "/a", { q: "1" }, { b: 1 })).toEqual({ status: 503, body: "no" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
