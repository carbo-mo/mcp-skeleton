import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isAuthenticated } from "@/lib/auth";
import { APPLY_TOOL, applyPrepared, writeKey } from "@/lib/confirm";
import { confirmLogLine } from "@/lib/confirm-notes";
import { getStore, type ConfirmationRecord } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { ToolServiceUnavailable } from "@/lib/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `tool`: the apply tool that saves the prepared change, e.g. apply_post_update. */
const bodySchema = z.object({ changeId: z.uuid(), tool: z.string().regex(APPLY_TOOL) });
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** A signed-in person confirms what was prepared. The assistant cannot reach this route. */
export async function POST(req: NextRequest) {
  if (!(await isAuthenticated(req))) return fail("Not signed in", 401);
  // Forms on other sites cannot send JSON without the browser asking us first.
  if (!req.headers.get("content-type")?.startsWith("application/json")) return fail("Unsupported request.", 415);
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return fail("Nothing to confirm.", 400);
  const { changeId, tool } = body.data;
  const key = writeKey();
  if (!key) return fail("Editing isn't set up on this server.", 503);

  // Kept with the conversation, so the card shows the result after a reload and the assistant learns what happened.
  const store = getStore(process.env.CHAT_DB_PATH || "./data/chat.db");
  const conversationId = store.conversationWithChange(changeId);
  const record = (r: Pick<ConfirmationRecord, "outcome" | "error">) => {
    const c: ConfirmationRecord = { changeId, conversationId: conversationId ?? "", kind: tool, ...r, at: new Date().toISOString() };
    console.error(`[chat] confirmed ${confirmLogLine(c)}`);
    if (conversationId) store.recordConfirmation(c);
  };

  try {
    const r = await applyPrepared(serverEnv().MCP_URL, tool, changeId, key);
    if (r.ok) {
      record({ outcome: r.data });
      return NextResponse.json({ outcome: r.data });
    }
    const error = r.error ?? "The change was refused.";
    record({ error });
    return fail(error, 409);
  } catch (err) {
    if (err instanceof ToolServiceUnavailable) return fail("Couldn't reach the MCP server. Nothing was sent.", 503);
    const error = "The connection was lost, so we don't know whether it worked. Check the record before trying again.";
    record({ error });
    return fail(error, 502);
  }
}
