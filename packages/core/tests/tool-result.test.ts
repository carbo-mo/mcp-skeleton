import { describe, expect, it } from "vitest";
import { MemoryAuditSink, ToolError, hashArgs, runTool, safeText } from "@mcp-skeleton/core";

describe("runTool", () => {
  const ctx = (audit: MemoryAuditSink) => ({ server: "s", tool: "t", audit });

  it("returns structured content and audits success", async () => {
    const audit = new MemoryAuditSink();
    const res = await runTool(ctx(audit), { a: 1 }, async () => ({ x: 1 }));
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toEqual({ x: 1 });
    expect(audit.events[0]).toMatchObject({ tool: "t", outcome: "ok", args_hash: hashArgs({ a: 1 }) });
  });

  it("converts ToolError to a safe error result", async () => {
    const audit = new MemoryAuditSink();
    const res = await runTool(ctx(audit), {}, async () => {
      throw new ToolError("not_found", "Nope.", { upstreamStatus: 404 });
    });
    expect(res.isError).toBe(true);
    const body = JSON.parse((res.content[0] as { text: string }).text);
    expect(body.error).toMatchObject({ kind: "not_found", message: "Nope.", retryable: false });
    expect(audit.events[0]).toMatchObject({ outcome: "error", error_kind: "not_found", upstream_status: 404 });
  });

  it("hides unexpected errors behind a generic message", async () => {
    const res = await runTool(ctx(new MemoryAuditSink()), {}, async () => {
      throw new Error("db password is hunter2");
    });
    expect(JSON.stringify(res)).not.toContain("hunter2");
  });
});

describe("hashArgs", () => {
  it("is independent of key order", () => {
    expect(hashArgs({ a: 1, b: 2 })).toBe(hashArgs({ b: 2, a: 1 }));
  });
});

describe("safeText", () => {
  it("strips control chars, collapses whitespace and truncates", () => {
    expect(safeText("a\n\n\tb")).toBe("a b");
    expect(safeText("x".repeat(300), 10)).toHaveLength(10);
    expect(safeText("   ")).toBeNull();
    expect(safeText(null)).toBeNull();
  });
});
