import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { DocStore, docsDir } from "@/lib/docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { name } = await params;
  const removed = new DocStore(docsDir()).remove(name);
  if (removed) console.error(`[chat] doc deleted: ${name}`);
  return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "File not found" }, { status: 404 });
}
