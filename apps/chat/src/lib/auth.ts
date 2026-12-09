// Shared-password sessions. Web Crypto only, so this works in proxy.ts and route handlers alike.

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
export async function isAuthenticated(req: { cookies: { get(name: string): { value: string } | undefined } }) {
  try {
    return await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  } catch {
    return false;
  }
}
