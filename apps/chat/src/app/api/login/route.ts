import { NextResponse, type NextRequest } from "next/server";
import { checkPassword, createSessionToken, SESSION_COOKIE, SESSION_TTL_SECONDS } from "@/lib/auth";

export const runtime = "nodejs";

// Simple in-memory throttle: 10 failed attempts per client per 15 minutes.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; since: number }>();

function clientKey(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export async function POST(req: NextRequest) {
  const key = clientKey(req);
  const now = Date.now();
  const entry = failures.get(key);
  if (entry && now - entry.since < WINDOW_MS && entry.count >= MAX_FAILURES) {
    return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
  }

  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";

  let ok = false;
  try {
    ok = password.length > 0 && (await checkPassword(password));
  } catch (err) {
    console.error("[chat] login misconfigured:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Sign-in isn't configured on the server." }, { status: 500 });
  }

  if (!ok) {
    const fresh = !entry || now - entry.since >= WINDOW_MS;
    failures.set(key, { count: fresh ? 1 : entry.count + 1, since: fresh ? now : entry.since });
    return NextResponse.json({ error: "Incorrect password." }, { status: 401 });
  }

  failures.delete(key);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(now), {
    httpOnly: true,
    sameSite: "lax",
    secure: req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return res;
}
