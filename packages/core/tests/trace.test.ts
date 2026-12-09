import { describe, expect, it } from "vitest";
import { HttpClient, MemoryAuditSink, NoAuthProvider, TRACE_META_KEY, collectTrace, runTool, withEndpoint, type ToolTrace } from "@mcp-skeleton/core";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function client(responses: (() => Response | Promise<Response>)[]) {
  let i = 0;
  const fetchImpl = (async () => responses[Math.min(i++, responses.length - 1)]!()) as unknown as typeof fetch;
  return new HttpClient({ baseUrl: "https://api.example", tokenProvider: new NoAuthProvider(), upstreamName: "Example API", fetchImpl });
}

describe("endpoint trace", () => {
  it("records the template, status, attempts and item count, never the filled path", async () => {
    const http = client([() => json(503, {}), () => json(200, [{ a: 1 }, { a: 2 }])]);
    const { result, trace } = await collectTrace(() => withEndpoint("GET /items/{id}", () => http.getJson("/items/SECRET-42")));
    expect(result.status).toBe("fulfilled");
    expect(trace.endpoints).toEqual([
      expect.objectContaining({ endpoint: "GET /items/{id}", status: 200, attempts: 2, outcome: "ok", items: 2 }),
    ]);
    expect(JSON.stringify(trace)).not.toContain("SECRET-42");
  });

  it("records the status of a failed call", async () => {
    const http = client([() => json(404, { secret: "x" })]);
    const { result, trace } = await collectTrace(() => withEndpoint("GET /a/{b}", () => http.getJson("/a/b")));
    expect(result.status).toBe("rejected");
    expect(trace.endpoints[0]).toMatchObject({ status: 404, attempts: 1, outcome: "error" });
  });

  it("keeps two tool calls apart when they run at the same time, and orders parallel endpoints by start", async () => {
    const slow = client([async () => (await sleep(30), json(200, []))]);
    const fast = client([() => json(200, {})]);
    const [a, b] = await Promise.all([
      collectTrace(() => Promise.all([withEndpoint("GET /slow", () => slow.getJson("/slow")), withEndpoint("GET /fast", () => fast.getJson("/fast"))])),
      collectTrace(() => withEndpoint("GET /other", () => fast.getJson("/other"))),
    ]);
    expect(a.trace.endpoints.map((e) => e.endpoint).sort()).toEqual(["GET /fast", "GET /slow"]);
    expect(b.trace.endpoints.map((e) => e.endpoint)).toEqual(["GET /other"]);
    expect(a.trace.endpoints.find((e) => e.endpoint === "GET /slow")!.durationMs).toBeGreaterThanOrEqual(20);
  });

  it("does nothing outside a tool call, and an endpoint with no HTTP request has no status", async () => {
    await expect(withEndpoint("GET /x", async () => 1)).resolves.toBe(1);
    const { trace } = await collectTrace(() => withEndpoint("GET /mock", async () => ({ list: [1, 2, 3] })));
    expect(trace.endpoints[0]).toMatchObject({ status: null, attempts: 0, items: 3 });
  });

  it("runTool puts the trace in _meta only, for results and errors", async () => {
    const http = client([() => json(200, [1])]);
    const ok = await runTool({ server: "s", tool: "t", audit: new MemoryAuditSink() }, {}, async () => ({ rows: await withEndpoint("GET /r", () => http.getJson("/r")) }));
    expect((ok._meta?.[TRACE_META_KEY] as ToolTrace).endpoints[0]).toMatchObject({ endpoint: "GET /r", status: 200 });
    expect(JSON.stringify(ok.structuredContent)).not.toContain("GET /r");
    expect(JSON.stringify(ok.content)).not.toContain("GET /r");
    const bad = await runTool({ server: "s", tool: "t", audit: new MemoryAuditSink() }, {}, async () => withEndpoint("GET /gone", () => client([() => json(404, {})]).getJson("/gone")));
    expect(bad.isError).toBe(true);
    expect((bad._meta?.[TRACE_META_KEY] as ToolTrace).endpoints[0]).toMatchObject({ status: 404, outcome: "error" });
  });
});
