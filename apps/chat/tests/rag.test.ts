import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkHtml, chunkMarkdown, chunkOpenApi, splitText } from "../src/lib/rag/extract";
import { DocIndex, ftsQuery, searchable, type Embedder } from "../src/lib/rag/index";
import { serverEnv } from "../src/lib/env";
import { SEARCH_DOCS, withDocSearch, type DocSearchBackend } from "../src/lib/rag/tool";
import type { ToolHost } from "../src/lib/mcp";

const spec = {
  openapi: "3.1.0",
  paths: {
    "/things/{id}": {
      get: { summary: "Get a thing", parameters: [{ name: "id", in: "path" }], responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/Thing" } } } } } },
      post: { summary: "Make a thing" },
    },
  },
  components: { schemas: { Thing: { properties: { clearingFileNumber: {}, self: { $ref: "#/components/schemas/Thing" } } } } },
};

describe("extraction", () => {
  it("keeps markdown heading paths and ignores # inside code", () => {
    const c = chunkMarkdown("# A\nintro text that is long enough\n## B\nbody text that is long enough\n```\n# not a heading\n```");
    expect(c.map((x) => x.section)).toEqual(["A", "A > B"]);
  });

  it("reads HTML headings and table cells without scripts", () => {
    const c = chunkHtml("<script>evil()</script><h1>Rules</h1><table><tr><td>New record</td><td>is created &amp; sent</td></tr></table>");
    expect(c).toEqual([{ section: "Rules", text: "New record is created & sent" }]);
  });

  it("describes operations, survives schema loops and marks writes", () => {
    const c = chunkOpenApi(spec);
    expect(c[0]!.text).toMatch(/clearingFileNumber/);
    expect(c[1]!.text).toMatch(/cannot call it/);
  });

  it("splits long text with overlap and always finishes", () => {
    const c = splitText("s", "word ".repeat(2000));
    expect(c.length).toBeGreaterThan(4);
    expect(Math.max(...c.map((x) => x.text.length))).toBeLessThanOrEqual(1800);
  });
});

describe("DocIndex", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rag-"));
    writeFileSync(join(dir, "guide.md"), "# Payments\nOverdue duties are listed in the payment queue.\n# Ships\nA vessel schedule lists port calls.");
    writeFileSync(join(dir, "spec.json"), JSON.stringify(spec));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const open = (e?: Embedder) => new DocIndex(":memory:", [{ dir }], e);

  it("finds the right section, also by the words inside a field name", async () => {
    const i = open();
    expect((await i.search("overdue payment")).hits[0]).toMatchObject({ document: "guide.md", section: "Payments" });
    expect((await i.search("clearing file")).hits[0]).toMatchObject({ document: "spec.json" });
  });

  it("follows added, changed and deleted files", async () => {
    const i = open();
    await i.search("x");
    writeFileSync(join(dir, "guide.md"), "# New\nBananas are now the main topic here.");
    expect((await i.search("bananas")).hits).toHaveLength(1);
    expect((await i.search("overdue")).hits).toHaveLength(0);
    rmSync(join(dir, "guide.md"));
    expect((await i.search("bananas")).hits).toHaveLength(0);
  });

  it("reports unreadable files every time and never follows symlinks", async () => {
    writeFileSync(join(dir, "bad.pdf"), "not a pdf");
    writeFileSync(join(dir, "data.json"), '{"rows":[]}');
    symlinkSync("/etc/hostname", join(dir, "link.txt"));
    const i = open();
    for (let n = 0; n < 2; n++) expect((await i.search("overdue")).unreadable.sort()).toEqual(["bad.pdf", "data.json"]);
    expect(i.stats().map((s) => s.document)).not.toContain("link.txt");
  });

  it("treats search operators as plain words", async () => {
    expect(ftsQuery('a "b* OR NEAR( -x')).toBe('"near"');
    expect((await open().search('" OR * NEAR( ^')).hits).toEqual([]);
    expect(searchable("clearingFileNumber")).toMatch(/clearing File Number/);
  });

  it("adds meaning when there is an embedder, and falls back to keywords if it fails", async () => {
    const embed = vi.fn(async (t: string[]) => t.map((x) => (/vessel|boat/.test(x) ? [1, 0] : [0, 1])));
    const r = await open({ model: "m", embed }).search("boat");
    expect(r.mode).toBe("keywords+meaning");
    expect(r.hits[0]!.section).toBe("Ships");
    const broken = await open({ model: "m", embed: async () => Promise.reject(new Error("down")) }).search("overdue");
    expect(broken).toMatchObject({ mode: "keywords", hits: [{ section: "Payments" }] });
  });
});

const backendOf = (search: DocSearchBackend["search"]): DocSearchBackend => ({ searchesFiles: false, search });

describe("search_docs tool", () => {
  const host: ToolHost = { tools: [], call: vi.fn(async () => ({ ok: true, text: "live" })), close: async () => {} };

  it("gives passages to the model but only sources to the interface", async () => {
    const t = withDocSearch(host, backendOf(async () => ({ mode: "keywords", hits: [{ document: "d", section: "s", text: "SECRET" }], unreadable: [] })), "c1");
    const r = await t.call(SEARCH_DOCS, { query: "q" });
    expect(r.text).toMatch(/SECRET/);
    expect(JSON.stringify(r.data)).not.toMatch(/SECRET/);
    expect((await t.call("get_declaration", {})).text).toBe("live");
  });

  it("turns a failure into a safe message", async () => {
    const t = withDocSearch(host, backendOf(async () => Promise.reject(new Error("/secret/path"))), "c1");
    const r = await t.call(SEARCH_DOCS, { query: "q" });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toMatch(/secret/);
  });

  it("passes the conversation and source on, and shows pages and kind in sources", async () => {
    const search = vi.fn(async () => ({ mode: "hybrid+rerank", hits: [{ document: "G.pdf", section: "2.1 Job", pages: [5, 6], kind: "guide", text: "T" }], unreadable: [] }));
    const t = withDocSearch(host, { searchesFiles: true, search }, "conv-9");
    const r = await t.call(SEARCH_DOCS, { query: "q", source: "files" });
    expect(search).toHaveBeenCalledWith("q", { conversationId: "conv-9", source: "files" });
    expect(r.data).toMatchObject({ sources: [{ id: "S1", document: "G.pdf", section: "2.1 Job", pages: [5, 6], kind: "guide" }] });
    // An unknown source means "all".
    await t.call(SEARCH_DOCS, { query: "q", source: "everything" });
    expect(search).toHaveBeenLastCalledWith("q", { conversationId: "conv-9", source: "all" });
  });

  it("offers the source filter only when attached files are searchable", () => {
    const params = (searchesFiles: boolean) =>
      JSON.stringify(withDocSearch(host, { searchesFiles, search: async () => ({ mode: "", hits: [], unreadable: [] }) }, "c").tools.find((x) => x.name === SEARCH_DOCS)!.parameters);
    expect(params(true)).toContain('"files"');
    expect(params(false)).not.toContain("source");
  });
});

describe("embedding settings", () => {
  const base = { FOUNDRY_BASE_URL: "https://a.example", FOUNDRY_API_KEY: "k", FOUNDRY_MODEL: "m" };
  it("accepts a second resource only with its own key", () => {
    const both = { ...base, FOUNDRY_EMBED_BASE_URL: "https://b.example", FOUNDRY_EMBED_API_KEY: "k2" };
    expect(serverEnv(both).FOUNDRY_EMBED_BASE_URL).toBe("https://b.example/openai/v1/");
    expect(() => serverEnv({ ...both, FOUNDRY_EMBED_API_KEY: "" })).toThrow(/both/);
    expect(serverEnv({ ...base, FOUNDRY_EMBED_BASE_URL: "", FOUNDRY_EMBED_API_KEY: "" }).FOUNDRY_EMBED_BASE_URL).toBeUndefined();
  });
});
