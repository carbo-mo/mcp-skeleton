import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getStore } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const attachments = () => getStore(process.env.CHAT_DB_PATH || "./data/chat.db").attachments;

/** Download an attachment. Always as a download, never rendered in the app's origin. */
export async function GET(req: NextRequest, { params }: Ctx) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const id = (await params).id;
  const a = attachments().get(id);
  const bytes = a && attachments().bytes(id);
  if (!a || !bytes) return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
  const ascii = a.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": a.mime,
      "content-length": String(bytes.byteLength),
      "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    },
  });
}

/** Remove an upload that was never sent (the × on the composer chip). Sent files stay with their conversation. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return attachments().removeUnbound((await params).id)
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Attachment not found" }, { status: 404 });
}
