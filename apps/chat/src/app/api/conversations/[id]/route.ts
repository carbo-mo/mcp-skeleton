import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { serverEnv } from "@/lib/env";
import { docSearchBackend } from "@/lib/rag/tool";
import { getStore } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const store = () => getStore(process.env.CHAT_DB_PATH || "./data/chat.db");

export async function GET(req: NextRequest, { params }: Ctx) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const conv = store().get((await params).id);
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  // Cards that were confirmed show their result instead of the Confirm button again.
  const confirmed = new Map(store().confirmationsFor(conv.id).map((c) => [c.changeId, { outcome: c.outcome, error: c.error, at: c.at }]));
  const messages = conv.uiMessages.map((m) => ({
    ...m,
    tools: m.tools.map((t) => {
      const id = (t.data as { change_id?: unknown } | undefined)?.change_id;
      const c = typeof id === "string" ? confirmed.get(id) : undefined;
      return c ? { ...t, data: { ...(t.data as object), confirmed: c } } : t;
    }),
  }));
  return NextResponse.json({ id: conv.id, title: conv.title, updatedAt: conv.updatedAt, messages });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const id = (await params).id;
  const removed = store().remove(id);
  if (removed) {
    // Its attached files' passages go too (Qdrant backend). Failure is logged, not shown: the files themselves are gone.
    try {
      await docSearchBackend(serverEnv()).deleteConversation?.(id);
    } catch (err) {
      console.error(`[rag] passages of conversation ${id} not deleted: ${err instanceof Error ? err.name : "error"}`);
    }
  }
  return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Conversation not found" }, { status: 404 });
}
