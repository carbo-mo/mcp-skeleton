import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, isAuthenticated, openModeAllows } from "./lib/auth";

const PUBLIC_PATHS = new Set(["/login", "/api/login"]);

/** Optimistic gate: unauthenticated pages go to /login, APIs get 401. Route handlers re-check. */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!authEnabled()) {
    // No APP_PASSWORD: open, but only to this machine.
    if (!openModeAllows(req)) {
      return new NextResponse("Sign-in is off, so this app only answers its own pages on this machine. Set APP_PASSWORD to use it any other way.", { status: 403 });
    }
    if (pathname === "/login") return NextResponse.redirect(new URL("/", req.url));
    return NextResponse.next();
  }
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
