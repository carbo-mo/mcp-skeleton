import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getStore } from "@/lib/db";
import { DocStore, docsDir } from "@/lib/docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * A person adds a sent attachment to the shared document library, so search_docs finds it in every chat.
 * Never called by the assistant.
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  if (!(await isAuthenticated(req))) return fail("Not signed in", 401);
  // Forms on other sites cannot send JSON without the browser asking us first.
  if (!req.headers.get("content-type")?.startsWith("application/json")) return fail("Unsupported request.", 415);
  const store = getStore(process.env.CHAT_DB_PATH || "./data/chat.db").attachments;
  const id = (await params).id;
  const a = store.get(id);
  const bytes = a && store.bytes(id);
  if (!a || !bytes) return fail("Attachment not found", 404);
  if (!a.hasText) return fail("This file has no text, so document search couldn't find anything in it.", 422);
  try {
    const doc = await new DocStore(docsDir()).save(a.name, bytes);
    console.error(`[chat] attachment ${a.id} added to document library as ${doc.name}`);
    return NextResponse.json({ doc }, { status: 201 });
  } catch (err) {
    console.error("[chat] add to library failed:", err instanceof Error ? err.message : err);
    return fail("Couldn't add this file to the document library.", 400);
  }
}
