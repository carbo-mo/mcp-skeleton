/**
 * Runs against a real Qdrant when QDRANT_URL is set (QDRANT_API_KEY too, if the server has one); skipped otherwise.
 * Uses a fake embedder and its own collections ("…__test-fake-embedder"), removed afterwards.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { qdrantClient } from "../src/qdrant";
import { DocSearch } from "../src/search";
import type { Embedder, Reranker } from "../src/types";

const client = qdrantClient();
const DIM = 64;

/** Bag-of-words hashing: similar words give similar vectors, enough to test the plumbing. */
const fakeEmbedder: Embedder = {
  model: "test-fake-embedder",
  dimensions: DIM,
  embed: async (texts) =>
    texts.map((t) => {
      const v = new Array<number>(DIM).fill(0);
      for (const w of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        let h = 0;
        for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % DIM]! += 1;
      }
      return v.some((x) => x) ? v : [1, ...new Array(DIM - 1).fill(0)];
    }),
};

/** Puts passages that contain the query's last word first. */
const fakeReranker: Reranker = {
  model: "test-reranker",
  rerank: async (query, docs, topN) => {
    const w = query.toLowerCase().split(/\s+/).pop()!;
    return docs
      .map((d, index) => ({ index, score: d.toLowerCase().includes(w) ? 0.9 : 0.1 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topN);
  },
};

describe.skipIf(!client)("DocSearch on Qdrant", { timeout: 30_000 }, () => {
  let dir: string;
  let search: DocSearch;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "rag-test-"));
    writeFileSync(join(dir, "guide.md"), "# Guide\n\n## Payments\n\nDuties are paid at the bank before release.\n\n## CPC\n\nCPC 11 00 is clearance for home use and free circulation.\n");
    writeFileSync(join(dir, "notes.txt"), "Containers need a seal number as per the bill of lading.");
    writeFileSync(join(dir, "image.png"), "not really an image");
    search = new DocSearch({ sources: [{ dir }], cachePath: ":memory:", client: client!, embedder: fakeEmbedder, reranker: fakeReranker });
    await search.docs.drop();
    await search.attachments.drop();
  });

  afterAll(async () => {
    await search?.docs.drop();
    await search?.attachments.drop();
    search?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("indexes the folder and lists files it can't read", async () => {
    const r = await search.sync();
    expect(r.indexed.sort()).toEqual(["guide.md", "notes.txt"]);
    expect(r.unreadable).toEqual(["image.png"]);
    // The guide's sections are tiny, so they share one passage.
    expect(await search.docs.count()).toBe(2);
    // Nothing changed: nothing is read again.
    expect((await search.sync()).indexed).toEqual([]);
  });

  it("finds exact codes and reranks", async () => {
    const r = await search.search("what is cpc 1100", { limit: 3 });
    expect(r.mode).toBe("hybrid+rerank");
    expect(r.hits[0]!.text).toContain("11 00");
    expect(r.hits[0]!.section).toBe("Guide");
    expect(r.hits[0]!.text).toContain("## CPC");
    const d = r.diagnostics!;
    expect(d.retrievers).toEqual(["dense", "text", "codes"]);
    expect(d).toMatchObject({ fusion: "rrf", limit: 3, filters: { conversationFiles: false }, embedder: { model: "test-fake-embedder", ok: true } });
    expect(d.collections).toEqual([expect.stringMatching(/^docs__/)]);
    expect(d.reranker).toMatchObject({ model: "test-reranker", ran: true, failed: false });
    expect(d.timings.searchMs).toBeGreaterThanOrEqual(0);
    expect(r.hits[0]!.fusedRank).toBeGreaterThanOrEqual(1);
  });

  it("re-indexes a changed file and drops a deleted one", async () => {
    writeFileSync(join(dir, "notes.txt"), "Seal numbers are checked against the manifest.");
    expect((await search.sync()).indexed).toEqual(["notes.txt"]);
    rmSync(join(dir, "notes.txt"));
    expect((await search.sync()).removed).toEqual(["notes.txt"]);
    const r = await search.search("seal manifest", { limit: 5, rerank: false });
    expect(r.hits.every((h) => h.document !== "notes.txt")).toBe(true);
  });

  it("keeps attachments inside their conversation", async () => {
    const n = await search.indexAttachment({ conversationId: "conv-a", attachmentId: "att-1", name: "invoice.txt", bytes: new TextEncoder().encode("Invoice INV-77 total 4471.00 incoterm DAP.") });
    expect(n).toBe(1);
    const mine = await search.search("invoice incoterm DAP", { conversationId: "conv-a", limit: 3 });
    expect(mine.hits[0]).toMatchObject({ document: "invoice.txt", kind: "attachment", attachmentId: "att-1" });
    const other = await search.search("invoice incoterm DAP", { conversationId: "conv-b", limit: 3 });
    expect(other.hits.some((h) => h.kind === "attachment")).toBe(false);
    const none = await search.search("invoice incoterm DAP", { limit: 3 });
    expect(none.hits.some((h) => h.kind === "attachment")).toBe(false);
    await search.deleteConversation("conv-a");
    expect(await search.attachments.count()).toBe(0);
  });

  it("re-indexes everything when Qdrant lost its data", async () => {
    await search.docs.drop();
    const r = await search.sync();
    expect(r.indexed).toEqual(["guide.md"]);
  });
});
