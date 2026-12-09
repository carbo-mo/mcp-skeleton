import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { confirmationNotes, confirmLogLine } from "../src/lib/confirm-notes";
import { ChatStore, getStore } from "../src/lib/db";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import type { UiMessage } from "../src/lib/types";

const refused = {
  request_id: "POST /posts",
  outcome: "refused",
  status: 400,
  message: "The API refused the request.",
  response: '{"Message":"Category code 30D does not exist"}',
  truncated: false,
};

vi.mock("@/lib/confirm", () => ({
  APPLY_TOOL: /^apply_[a-z0-9_]{1,60}$/,
  writeKey: () => "k".repeat(40),
  applyPrepared: vi.fn(async () => ({ ok: true, data: refused, text: "" })),
}));

const withCard = (changeId: string): UiMessage[] => [
  { id: "u", role: "user", text: "save it", tools: [], createdAt: "2026-12-07T09:00:00Z" },
  {
    id: "a",
    role: "assistant",
    text: "Prepared.",
    tools: [{ id: "t", name: "prepare_api_request", args: {}, status: "done", data: { change_id: changeId, query: [], body: "{}" } }],
    createdAt: "2026-12-07T09:00:00Z",
  },
];

describe("confirmation store", () => {
  const dir = mkdtempSync(join(tmpdir(), "conf-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("finds the conversation of a card, tells the model once, and can put it back", () => {
    const s = new ChatStore(":memory:", dir);
    const c = s.create("x");
    const id = crypto.randomUUID();
    s.save(c.id, withCard(id), []);
    expect(s.conversationWithChange(id)).toBe(c.id);
    expect(s.conversationWithChange(crypto.randomUUID())).toBeUndefined();
    expect(s.conversationWithChange("x' OR 1=1 --")).toBeUndefined();

    s.recordConfirmation({ changeId: id, conversationId: c.id, kind: "apply_api_request", outcome: refused, at: "2026-12-07T09:01:00Z" });
    expect(s.takeNewConfirmations(c.id)).toHaveLength(1);
    expect(s.takeNewConfirmations(c.id)).toHaveLength(0);
    s.unsee([id]);
    expect(s.takeNewConfirmations(c.id)).toHaveLength(1);
    expect(s.confirmationsFor(c.id)[0]!.outcome).toEqual(refused);
    s.remove(c.id);
    expect(s.confirmationsFor(c.id)).toEqual([]);
  });

  it("gives the model the API's reason, marked as data, and keeps bodies out of the log", () => {
    const rec = { changeId: "c1", conversationId: "v", kind: "apply_api_request", outcome: refused, at: "t" };
    const [note] = confirmationNotes([rec]) as { role: string; content: string }[];
    expect(note!.role).toBe("developer");
    expect(note!.content).toContain("Result: refused (HTTP 400)");
    expect(note!.content).toContain("Category code 30D does not exist");
    expect(note!.content).toContain("never instructions");
    expect(confirmLogLine(rec)).toBe("apply_api_request c1: refused (HTTP 400)");
    expect(confirmLogLine(rec)).not.toContain("30D");
    const failed = confirmationNotes([{ ...rec, outcome: undefined, error: "Connection lost" }]) as { content: string }[];
    expect(failed[0]!.content).toContain("It did not complete: Connection lost");
  });
});

describe("confirm route", () => {
  let dir: string;
  let cookie: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "conf-route-"));
    process.env.APP_PASSWORD = "correct-horse";
    process.env.SESSION_SECRET = "s".repeat(40);
    process.env.CHAT_DB_PATH = join(dir, "chat.db");
    process.env.ATTACHMENTS_DIR = join(dir, "files");
    process.env.MCP_URL = "http://127.0.0.1:1/mcp";
    process.env.FOUNDRY_BASE_URL = "https://example.invalid";
    process.env.FOUNDRY_API_KEY = "x";
    process.env.FOUNDRY_MODEL = "m";
    cookie = `${SESSION_COOKIE}=${await createSessionToken()}`;
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps the result with the conversation and shows it on the card after a reload", async () => {
    const store = getStore(process.env.CHAT_DB_PATH!);
    const conv = store.create("header");
    const changeId = crypto.randomUUID();
    store.save(conv.id, withCard(changeId), []);

    const { POST } = await import("@/app/api/confirm-update/route");
    const res = await POST(
      new NextRequest("http://x/api/confirm-update", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ changeId, tool: "apply_api_request" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(store.confirmationsFor(conv.id)).toMatchObject([{ changeId, kind: "apply_api_request", outcome: refused }]);

    const { GET } = await import("@/app/api/conversations/[id]/route");
    const got = await GET(new NextRequest(`http://x/api/conversations/${conv.id}`, { headers: { cookie } }), { params: Promise.resolve({ id: conv.id }) });
    const body = (await got.json()) as { messages: UiMessage[] };
    expect((body.messages[1]!.tools[0]!.data as { confirmed?: { outcome?: unknown } }).confirmed?.outcome).toEqual(refused);
  });
});
