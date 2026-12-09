import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { DocStore, sharedDir } from "@/lib/docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Download one shared file. Always as an attachment, never rendered inline. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { name } = await params;
  const file = new DocStore(sharedDir()).read(name);
  if (!file) return NextResponse.json({ error: "File not found" }, { status: 404 });
  console.error(`[chat] shared file downloaded: ${name}`);
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(file.size),
      "Content-Disposition": `attachment; filename="${name.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
