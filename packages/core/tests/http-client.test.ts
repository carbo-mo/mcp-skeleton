import { describe, expect, it, vi } from "vitest";
import { HttpClient, NoAuthProvider, StaticTokenProvider, ToolError } from "@mcp-skeleton/core";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function client(fetchImpl: typeof fetch, extra: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}) {
  return new HttpClient({ baseUrl: "https://api.example/v1/", tokenProvider: new NoAuthProvider(), upstreamName: "Example API", fetchImpl, ...extra });
}

describe("HttpClient", () => {
  it("builds URLs, drops empty query params and sends auth headers", async () => {
    const fetchMock = vi.fn(async () => json(200, { ok: true }));
    const c = client(fetchMock as unknown as typeof fetch, { tokenProvider: new StaticTokenProvider("t0k") });
    await expect(c.getJson("/orders", { status: "Draft", empty: "", none: undefined })).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe("https://api.example/v1/orders?status=Draft");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t0k");
  });

  it.each([
    [404, "not_found"],
    [403, "forbidden"],
    [401, "unauthenticated"],
    [400, "invalid_input"],
    [500, "upstream_error"],
  ])("maps HTTP %i to %s without leaking the body", async (status, kind) => {
    const c = client((async () => json(status, { secret: "internal stack trace" })) as unknown as typeof fetch);
    const err = await c.getJson("/x").catch((e) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(err.kind).toBe(kind);
    expect(err.safeMessage).not.toContain("internal stack trace");
  });

  it("retries GET on 503 then succeeds", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json(503, {})).mockResolvedValueOnce(json(200, { ok: 1 }));
    const c = client(fetchMock as unknown as typeof fetch);
    await expect(c.getJson("/x")).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never retries POST", async () => {
    const fetchMock = vi.fn(async () => json(503, {}));
    const c = client(fetchMock as unknown as typeof fetch);
    await expect(c.postJson("/x", {})).rejects.toMatchObject({ kind: "upstream_unavailable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports timeouts as upstream_unavailable", async () => {
    const slow = ((_u: URL, init: RequestInit) =>
      new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const c = client(slow, { timeoutMs: 20, maxRetries: 0 });
    await expect(c.getJson("/x")).rejects.toMatchObject({ kind: "upstream_unavailable", safeMessage: "Example API did not respond in time." });
  });
});

describe("auth providers", () => {
  it("BasicAuthProvider and ApiKeyProvider build their headers", async () => {
    const { BasicAuthProvider, ApiKeyProvider } = await import("@mcp-skeleton/core");
    expect(await new BasicAuthProvider("u", "p").getAuthHeaders()).toEqual({ Authorization: `Basic ${btoa("u:p")}` });
    expect(await new ApiKeyProvider("X-API-Key", "k").getAuthHeaders()).toEqual({ "X-API-Key": "k" });
  });

  it("ClientCredentialsProvider caches the token, shares one request and refreshes before expiry", async () => {
    const { ClientCredentialsProvider } = await import("@mcp-skeleton/core");
    let t = 0;
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(String(init?.body)).toContain("grant_type=client_credentials");
      return json(200, { access_token: `tok${fetchMock.mock.calls.length}`, expires_in: 120 });
    });
    const p = new ClientCredentialsProvider({ tokenUrl: "https://idp/token", clientId: "c", clientSecret: "s", scope: "api/.default", fetchImpl: fetchMock as unknown as typeof fetch, now: () => t });
    const [a, b] = await Promise.all([p.getAuthHeaders(), p.getAuthHeaders()]);
    expect(a).toEqual({ Authorization: "Bearer tok1" });
    expect(b).toEqual(a);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    t = 61_000; // inside the last minute of a 120 s token
    expect(await p.getAuthHeaders()).toEqual({ Authorization: "Bearer tok2" });
  });

  it("ClientCredentialsProvider never surfaces the token endpoint's body", async () => {
    const { ClientCredentialsProvider } = await import("@mcp-skeleton/core");
    const p = new ClientCredentialsProvider({ tokenUrl: "https://idp/token", clientId: "c", clientSecret: "s", fetchImpl: (async () => json(401, { error: "secret s is wrong" })) as unknown as typeof fetch });
    await expect(p.getAuthHeaders()).rejects.toThrow("Token request failed with HTTP 401");
  });
});

describe("HttpClient auth failures", () => {
  it("reports a failed token fetch as unauthenticated, sends nothing, and drops a token after a 401", async () => {
    const fetchMock = vi.fn(async () => json(401, {}));
    const failing = { getAuthHeaders: async () => Promise.reject(new Error("Token request failed with HTTP 500")) };
    const c1 = client(fetchMock as unknown as typeof fetch, { tokenProvider: failing });
    await expect(c1.sendOnce("POST", "/x")).rejects.toMatchObject({ kind: "unauthenticated", safeMessage: "The MCP server could not authenticate with Example API." });
    expect(fetchMock).not.toHaveBeenCalled();

    const invalidate = vi.fn();
    const c2 = client(fetchMock as unknown as typeof fetch, { tokenProvider: { getAuthHeaders: async () => ({ Authorization: "Bearer old" }), invalidate } });
    await expect(c2.getJson("/x")).rejects.toMatchObject({ kind: "unauthenticated" });
    expect(invalidate).toHaveBeenCalled();
  });
});
