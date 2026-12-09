import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { DocStore, sharedDir } from "@/lib/docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List the files the team can download (see sharedDir). */
export async function GET(req: NextRequest) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ files: new DocStore(sharedDir()).list() });
}
