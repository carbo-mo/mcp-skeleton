// Shared-password sessions. Web Crypto only, so this works in proxy.ts and route handlers alike.
// Sign-in is ON when APP_PASSWORD is set. Without it the app is open, for trying it out on your own machine:
// proxy.ts then only answers requests addressed to localhost, and deploy/appservice/startup.sh refuses to start.

/** Whether people must sign in (APP_PASSWORD is set). */
export function authEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.APP_PASSWORD;
}

/** Sign-in off is for local use only: the request must be addressed to this machine. */
export function isLoopbackHost(host: string | null | undefined): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host ?? "");
}

type Req = { method?: string; headers: { get(name: string): string | null } };

/**
 * With sign-in off, who may use the app: only a browser on this machine, on this app's own pages.
 * - Host must be localhost (stops DNS rebinding). The servers bind to 127.0.0.1, so the network can't forge it.
 * - The client is this machine: a tunnel or reverse proxy in front reports the real (remote) client.
 * - Changes (anything but GET/HEAD) must come from this app's own pages: no cookie protects open mode,
 *   so this stops other websites from posting to it.
 */
export function openModeAllows(req: Req): boolean {
  const h = req.headers;
  if (!isLoopbackHost(h.get("host"))) return false;
  // Next.js fills x-forwarded-for from the socket when it is absent; a proxy or tunnel puts the real client there.
  const client = h.get("x-forwarded-for");
  if (client !== null && !/^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/.test(client.trim())) return false;
  const fwdHost = h.get("x-forwarded-host");
  if ((fwdHost !== null && fwdHost.toLowerCase() !== h.get("host")!.toLowerCase()) || h.get("forwarded")) return false;
  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return true;
  const site = h.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = h.get("origin");
  return !!origin && origin.replace(/^https?:\/\//i, "").toLowerCase() === h.get("host")!.toLowerCase();
}

export const SESSION_COOKIE = "app_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

const enc = new TextEncoder();

function requireEnv(name: "APP_PASSWORD" | "SESSION_SECRET", minLength: number): string {
  const value = process.env[name];
  if (!value || value.length < minLength) {
    throw new Error(`${name} must be set (at least ${minLength} characters)`);
  }
  return value;
}

/** Keyed on secret + password, so changing the password signs everyone out. */
function sessionKey(): string {
  return `${requireEnv("SESSION_SECRET", 32)}\u0000${requireEnv("APP_PASSWORD", 8)}`;
}

async function hmac(key: string, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function createSessionToken(now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + SESSION_TTL_SECONDS;
  const body = `v1.${exp}`;
  return `${body}.${b64url(await hmac(sessionKey(), body))}`;
}

export async function verifySessionToken(token: string | undefined, now = Date.now()): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isInteger(exp) || exp * 1000 <= now) return false;
  const expected = b64url(await hmac(sessionKey(), `v1.${exp}`));
  return constantTimeEqual(enc.encode(expected), enc.encode(parts[2]!));
}

export async function checkPassword(input: string): Promise<boolean> {
  const secret = requireEnv("SESSION_SECRET", 32);
  const [a, b] = await Promise.all([hmac(secret, input), hmac(secret, requireEnv("APP_PASSWORD", 8))]);
  return constantTimeEqual(a, b);
}

/** For route handlers: defence in depth on top of proxy.ts. */
export async function isAuthenticated(req: Req & { cookies: { get(name: string): { value: string } | undefined } }) {
  if (!authEnabled()) return openModeAllows(req);
  try {
    return await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  } catch {
    return false;
  }
}
