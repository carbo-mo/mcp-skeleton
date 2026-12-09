import { describe, expect, it } from "vitest";
import { chunkBlocks, contextText, splitLong } from "../src/chunk";
import { markdownBlocks, openApiBlocks } from "../src/readers/index";
import { findGutter } from "../src/readers/pdf";
import { codes, documentTitle, searchable, tokens } from "../src/text";
import { pointId } from "../src/qdrant";
import type { Block } from "../src/types";

const para = (words: number, tag = "word") => Array.from({ length: words }, (_, i) => `${tag}${i}`).join(" ") + ".";

describe("chunkBlocks", () => {
  it("starts a passage at every level-1/2 heading and keeps the heading path and pages", () => {
    const blocks: Block[] = [
      { type: "heading", level: 1, text: "2. Workflow", page: 4 },
      { type: "text", text: para(150, "a"), page: 4 },
      { type: "heading", level: 2, text: "2.1 Job File", page: 5 },
      { type: "text", text: para(150, "b"), page: 5 },
      { type: "text", text: para(40, "c"), page: 6 },
    ];
    const chunks = chunkBlocks(blocks, "Guide - V1.2.pdf", "guide");
    expect(chunks.map((c) => c.sectionPath)).toEqual([["2. Workflow"], ["2. Workflow", "2.1 Job File"]]);
    expect(chunks[1]!.pages).toEqual([5, 6]);
    expect(chunks.map((c) => c.chunkNo)).toEqual([0, 1]);
  });

  it("merges small level-3 sections and keeps their titles in the text", () => {
    const blocks: Block[] = [
      { type: "heading", level: 2, text: "Tabs" },
      { type: "heading", level: 3, text: "General" },
      { type: "text", text: "Short general text." },
      { type: "heading", level: 3, text: "Routing" },
      { type: "text", text: "Short routing text." },
    ];
    const [only, ...rest] = chunkBlocks(blocks, "g.md", "internal");
    expect(rest).toHaveLength(0);
    expect(only!.text).toContain("### Routing");
    expect(only!.text).toContain("General");
    expect(only!.sectionPath).toEqual(["Tabs"]);
  });

  it("splits a long section with a short overlap and never exceeds the limit by much", () => {
    const text = Array.from({ length: 30 }, (_, i) => para(30, `p${i}x`)).join("\n\n");
    const chunks = chunkBlocks([{ type: "heading", level: 1, text: "Long" }, { type: "text", text }], "l.md", "internal", { maxTokens: 300 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(tokens(c.text)).toBeLessThanOrEqual(300 + 90);
    // The last paragraph of one passage opens the next.
    const lastOfFirst = chunks[0]!.text.split("\n\n").pop()!;
    expect(chunks[1]!.text.startsWith(lastOfFirst)).toBe(true);
  });

  it("folds scraps into the passage before", () => {
    const blocks: Block[] = [
      { type: "heading", level: 1, text: "A" },
      { type: "text", text: para(200) },
      { type: "heading", level: 1, text: "B" },
      { type: "text", text: "Tiny." },
    ];
    const chunks = chunkBlocks(blocks, "x.md", "internal");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text.endsWith("Tiny.")).toBe(true);
  });
});

describe("splitLong", () => {
  it("splits tables by rows and repeats the header", () => {
    const rows = Array.from({ length: 200 }, (_, i) => `| ${i} | value ${i} with some words |`);
    const table = ["| No | Value |", "| --- | --- |", ...rows].join("\n");
    const parts = splitLong(table, 200);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(p.startsWith("| No | Value |\n| --- | --- |")).toBe(true);
    expect(parts.join("\n").match(/value \d+/g)).toHaveLength(200);
  });
});

describe("readers", () => {
  it("markdown keeps code fences and tables whole", () => {
    const blocks = markdownBlocks("# T\n\nText one.\n\n```\na\n\nb\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "text", "text", "text"]);
    expect(blocks[2]).toMatchObject({ atomic: true, text: "```\na\n\nb\n```" });
    expect(blocks[3]).toMatchObject({ atomic: true });
  });

  it("OpenAPI gives one heading and one atomic block per operation", () => {
    const blocks = openApiBlocks({
      openapi: "3.0.0",
      paths: { "/orders/{orderId}": { get: { summary: "Get order", parameters: [{ name: "orderId", in: "path", required: true }] }, post: { summary: "Save" } } },
    });
    expect(blocks.filter((b) => b.type === "heading").map((b) => b.text)).toEqual(["GET /orders/{orderId}", "POST /orders/{orderId}"]);
    expect(blocks[1]).toMatchObject({ atomic: true });
    expect(blocks[3]!.text).toContain("This operation writes data.");
  });

  it("finds the gutter between two side-by-side tables, and none on a normal page", () => {
    const left = Array.from({ length: 30 }, (_, i) => ({ x: 40 + (i % 3) * 300, w: 250 }));
    const right = Array.from({ length: 30 }, (_, i) => ({ x: 1250 + (i % 3) * 300, w: 250 }));
    const gutter = findGutter([...left, ...right], 2400);
    expect(gutter).toBeGreaterThan(1090);
    expect(gutter).toBeLessThan(1250);
    const prose = Array.from({ length: 40 }, () => ({ x: 58, w: 470 }));
    expect(findGutter(prose, 595)).toBeUndefined();
  });
});

describe("text", () => {
  it("codes keeps identifiers and joins spaced CPC pairs", () => {
    const c = codes("CPC 11 00 and A1100; field dateTimeCreated, type CON_IM, status 29.").split(" ");
    expect(c).toEqual(expect.arrayContaining(["1100", "a1100", "datetimecreated", "con_im", "29", "cpc"]));
    expect(c).not.toContain("and");
  });

  it("searchable adds the words of camelCase names", () => {
    expect(searchable("clearingFileNumber")).toContain("clearing File Number");
  });

  it("documentTitle drops extension and version", () => {
    expect(documentTitle("Billing - Invoices - User Guide - V1.2.pdf")).toBe("Billing - Invoices - User Guide");
    expect(documentTitle("CPC-Chart-July-2020 (2).pdf")).toBe("CPC-Chart-July-2020");
  });

  it("contextText says where a passage comes from", () => {
    expect(contextText({ document: "G - V1.2.pdf", sectionPath: ["2. Flow", "2.1 Job"], pages: [5, 6], text: "Body" })).toBe("G › 2. Flow › 2.1 Job (page 5–6)\n\nBody");
  });

  it("pointId is a stable UUID", () => {
    expect(pointId("a#1")).toBe(pointId("a#1"));
    expect(pointId("a#1")).not.toBe(pointId("a#2"));
    expect(pointId("a#1")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
