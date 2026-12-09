import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "./lib/auth";

const PUBLIC_PATHS = new Set(["/login", "/api/login"]);

/** Optimistic gate: unauthenticated pages go to /login, APIs get 401. Route handlers re-check. */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();
  if (await isAuthenticated(req)) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
