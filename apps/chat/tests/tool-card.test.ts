import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { activityLabel, ToolResult } from "../src/components/ToolCard";
import type { ToolEvent } from "../src/lib/types";

const done = (name: string, data: unknown): ToolEvent => ({ id: "1", name, args: {}, status: "done", data });
const html = (ev: ToolEvent) => {
  const node = ToolResult({ ev });
  return node ? renderToStaticMarkup(node as ReactElement) : "";
};

describe("generic tool card", () => {
  it("draws fields, a table per list and folded nested records, with paging in the foot", () => {
    const out = html(done("list_posts", { user_id: 1, posts: [{ id: 1, title: "First" }, { id: 2, title: "Second" }], page: 1, total: 9, has_more: true, author: { name: "Ann" } }));
    expect(out).toContain("User id");
    expect(out).toContain("<table");
    expect(out).toContain("Second");
    expect(out).toContain("2 shown of 9 · page 1 · more available");
    expect(out).toContain("<details");
    expect(out).toContain("Ann");
  });

  it("draws nothing for an empty result or for tools shown elsewhere", () => {
    expect(html(done("get_user", {}))).toBe("");
    expect(html(done("show_plan", { steps: [{ label: "x" }] }))).toBe("");
    expect(html(done("suggest_next", { suggestions: [] }))).toBe("");
  });

  it("turns any prepare_ result into a Confirm card named after the record", () => {
    const out = html(done("prepare_post_update", { change_id: "c", post_id: 1, changes: [{ field: "title", label: "Title", before: "a", after: "b" }], expires_in_minutes: 10 }));
    expect(out).toContain("Change post id 1");
    expect(out).toContain("Confirm and save");
  });

  it("labels activity from the config, with a fallback for unknown tools", () => {
    expect(activityLabel({ id: "1", name: "get_user", args: { user_id: 3 }, status: "running" })).toBe("Fetching user (user id: 3)");
    expect(activityLabel({ id: "1", name: "do_thing", args: {}, status: "done" })).toBe("Ran do_thing");
  });
});
