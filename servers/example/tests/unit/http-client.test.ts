import { describe, expect, it, vi } from "vitest";
import { HttpClient, NoAuthProvider } from "@mcp-skeleton/core";
import { HttpExampleClient } from "../../src/clients/example/http.js";
import { buildClient, tokenProvider } from "../../src/bootstrap.js";
import { loadServerConfig } from "../../src/config.js";
import { MockExampleClient } from "../../src/clients/example/mock.js";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function client(fetchImpl: (url: URL, init?: RequestInit) => Promise<Response>) {
  const f = vi.fn(fetchImpl);
  const http = new HttpClient({ baseUrl: "https://api.example/", tokenProvider: new NoAuthProvider(), upstreamName: "Example API", fetchImpl: f as unknown as typeof fetch, maxRetries: 0 });
  return { c: new HttpExampleClient(http), f };
}

describe("HttpExampleClient", () => {
  it("calls the documented paths and query names", async () => {
    const { c, f } = client(async () => json(200, []));
    await c.listPosts({ userId: 3, start: 20, limit: 11 });
    expect(String(f.mock.calls[0]![0])).toBe("https://api.example/posts?userId=3&_start=20&_limit=11");
  });

  it("maps 404 to undefined, so tools report a precise not-found", async () => {
    const { c } = client(async () => json(404, {}));
    await expect(c.getUser(9)).resolves.toBeUndefined();
    await expect(c.getPost(9)).resolves.toBeUndefined();
  });

  it("updates with one PUT of the whole record", async () => {
    const { c, f } = client(async () => json(200, { id: 1 }));
    await c.updatePost({ id: 1, userId: 1, title: "t", body: "b" });
    const [url, init] = f.mock.calls[0]!;
    expect([String(url), init?.method, JSON.parse(String(init?.body))]).toEqual(["https://api.example/posts/1", "PUT", { id: 1, userId: 1, title: "t", body: "b" }]);
  });
});

describe("config and auth", () => {
  it("defaults to the mock client, read-only, no auth", () => {
    const cfg = loadServerConfig({});
    expect(cfg).toMatchObject({ API_CLIENT: "mock", API_AUTH: "none", API_WRITES: "off", API_FULL_ACCESS: "off" });
    expect(buildClient(cfg)).toBeInstanceOf(MockExampleClient);
  });

  it.each([
    [{ API_AUTH: "bearer" }, /API_TOKEN/],
    [{ API_AUTH: "basic", API_USERNAME: "u" }, /API_USERNAME/],
    [{ API_AUTH: "api_key" }, /API_KEY/],
    [{ API_AUTH: "oauth", OAUTH_TOKEN_URL: "https://idp/token" }, /OAUTH_TOKEN_URL/],
  ])("asks for the credentials API_AUTH needs: %j", (env, missing) => {
    expect(() => loadServerConfig({ API_CLIENT: "http", ...env } as never)).toThrow(missing);
  });

  it("writes need a WRITE_KEY of 32+ characters", () => {
    expect(() => loadServerConfig({ API_WRITES: "on" } as never)).toThrow(/WRITE_KEY/);
    expect(() => loadServerConfig({ API_WRITES: "on", WRITE_KEY: "short" } as never)).toThrow(/WRITE_KEY/);
  });

  it("builds the header each auth scheme sends", async () => {
    const headers = (env: Record<string, string>) => tokenProvider(loadServerConfig({ API_CLIENT: "http", ...env } as never)).getAuthHeaders();
    expect(await headers({ API_AUTH: "bearer", API_TOKEN: "t" })).toEqual({ Authorization: "Bearer t" });
    expect(await headers({ API_AUTH: "api_key", API_KEY: "k", API_KEY_HEADER: "Ocp-Apim-Subscription-Key" })).toEqual({ "Ocp-Apim-Subscription-Key": "k" });
    expect(await headers({ API_AUTH: "none" })).toEqual({});
  });
});

describe("transport security", () => {
  it("sends credentials only over https (localhost exempt)", () => {
    const cfg = (env: Record<string, string>) => () => loadServerConfig({ API_CLIENT: "http", API_AUTH: "bearer", API_TOKEN: "t", ...env } as never);
    expect(cfg({ API_BASE_URL: "http://api.example.com" })).toThrow(/API_BASE_URL/);
    expect(cfg({ API_BASE_URL: "http://127.0.0.1:9000" })).not.toThrow();
    expect(cfg({ API_BASE_URL: "https://api.example.com" })).not.toThrow();
    expect(cfg({ API_AUTH: "oauth", OAUTH_TOKEN_URL: "http://idp.example.com/token", OAUTH_CLIENT_ID: "c", OAUTH_CLIENT_SECRET: "s" })).toThrow(/OAUTH_TOKEN_URL/);
  });
});
