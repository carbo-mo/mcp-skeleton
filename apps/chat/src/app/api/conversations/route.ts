import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getStore } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const store = getStore(process.env.CHAT_DB_PATH || "./data/chat.db");
  return NextResponse.json({ conversations: store.list() });
}
