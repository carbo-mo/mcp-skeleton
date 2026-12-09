import { readFileSync } from "node:fs";
import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { DocStore, docsDir } from "@/lib/docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Show a document-search PDF inside the app, for people who are signed in (owner decision 2026-12-08: view only).
 * Served inline and never cached; the app offers no download link. Only this site may frame it.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { name } = await params;
  const path = new DocStore(docsDir()).pdfPath(name);
  if (!path) return NextResponse.json({ error: "Document not found" }, { status: 404 });
  console.error(`[chat] doc viewed: ${name}`);
  return new NextResponse(new Uint8Array(readFileSync(path)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Security-Policy": "frame-ancestors 'self'",
      "Referrer-Policy": "same-origin",
    },
  });
}
