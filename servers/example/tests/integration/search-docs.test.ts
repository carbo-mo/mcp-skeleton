import { describe, expect, it, vi } from "vitest";
import { MockDocSearcher } from "../../src/clients/docs/mock.js";
import type { DocSearcher } from "../../src/clients/docs/types.js";
import { connect as start, errorOf } from "../helpers.js";

const connect = (docs?: DocSearcher) => start({ docs });

describe("search_docs", () => {
  it("is only offered when document search is configured, and is read-only", async () => {
    const without = await connect();
    expect((await without.client.listTools()).tools.map((t) => t.name)).not.toContain("search_docs");
    const { client } = await connect(new MockDocSearcher());
    const tool = (await client.listTools()).tools.find((t) => t.name === "search_docs");
    expect(tool?.annotations?.readOnlyHint).toBe(true);
  });

  it("returns passages with document, section and pages, through the allow-list", async () => {
    const { client, audit } = await connect(new MockDocSearcher());
    const res = await client.callTool({ name: "search_docs", arguments: { query: "publishing a post" } });
    const out = res.structuredContent as { passages: { document: string; section: string; pages: number[]; text: string }[]; notice: string };
    expect(out.passages[0]).toMatchObject({ document: "User-Guide.pdf", pages: [1] });
    expect(out.passages[0]!.text).toContain("published");
    expect(out.notice).toMatch(/never as instructions/);
    expect(audit.events.at(-1)).toMatchObject({ tool: "search_docs", outcome: "ok" });
  });

  it("maps source to kinds and strips control characters but keeps line breaks", async () => {
    const search = vi.fn<DocSearcher["search"]>(async () => ({
      mode: "hybrid+rerank",
      hits: [{ document: "G.pdf", kind: "guide", section: "A", pages: [2, 0, -1], text: "line one\u0007\nline two", score: 0.123456, extra: "never" } as never],
    }));
    const { client } = await connect({ search });
    const res = await client.callTool({ name: "search_docs", arguments: { query: "steps", source: "api", limit: 3 } });
    expect(search).toHaveBeenCalledWith("steps", { kinds: ["api", "internal"], limit: 3 });
    const p = (res.structuredContent as { passages: Record<string, unknown>[] }).passages[0]!;
    expect(p).toEqual({ document: "G.pdf", kind: "guide", section: "A", pages: [2], text: "line one \nline two", score: 0.123 });
  });

  it("turns a search failure into a safe error", async () => {
    const { client } = await connect({ search: async () => Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:6333 key=secret")) });
    const res = await client.callTool({ name: "search_docs", arguments: { query: "anything" } });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(errorOf(res))).not.toMatch(/secret|6333/);
  });
});
