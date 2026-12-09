import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkPassword, createSessionToken, SESSION_TTL_SECONDS, verifySessionToken } from "../src/lib/auth";
import { ChatStore, titleFrom } from "../src/lib/db";
import { ConfigError, normalizeFoundryUrl, serverEnv } from "../src/lib/env";

describe("session tokens", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.APP_PASSWORD = "correct-horse";
    process.env.SESSION_SECRET = "s".repeat(40);
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("accepts a fresh token and rejects tampered or expired ones", async () => {
    const now = Date.now();
    const token = await createSessionToken(now);
    expect(await verifySessionToken(token, now)).toBe(true);
    expect(await verifySessionToken(`${token}x`, now)).toBe(false);
    expect(await verifySessionToken(token.replace(/^v1\.\d+/, `v1.${Math.floor(now / 1000) + 999999}`), now)).toBe(false);
    expect(await verifySessionToken(token, now + (SESSION_TTL_SECONDS + 1) * 1000)).toBe(false);
    expect(await verifySessionToken(undefined)).toBe(false);
  });

  it("invalidates sessions when the password changes", async () => {
    const token = await createSessionToken();
    process.env.APP_PASSWORD = "a-new-password";
    expect(await verifySessionToken(token)).toBe(false);
  });

  it("checks the password", async () => {
    expect(await checkPassword("correct-horse")).toBe(true);
    expect(await checkPassword("wrong")).toBe(false);
  });

  it("refuses to run without a strong enough secret", async () => {
    process.env.SESSION_SECRET = "short";
    await expect(createSessionToken()).rejects.toThrow(/SESSION_SECRET/);
  });
});

describe("env", () => {
  it("normalises Foundry URLs to the v1 endpoint", () => {
    expect(normalizeFoundryUrl("https://r.openai.azure.com")).toBe("https://r.openai.azure.com/openai/v1/");
    expect(normalizeFoundryUrl("https://r.openai.azure.com/openai/v1")).toBe("https://r.openai.azure.com/openai/v1/");
    expect(normalizeFoundryUrl("https://r.services.ai.azure.com/openai/v1/?api-version=x")).toBe(
      "https://r.services.ai.azure.com/openai/v1/",
    );
    expect(() => normalizeFoundryUrl("https://r.openai.azure.com/openai/deployments/gpt/chat")).toThrow(ConfigError);
  });

  it("names missing variables without echoing values", () => {
    expect(() => serverEnv({ FOUNDRY_API_KEY: "secret-value" })).toThrow(/FOUNDRY_BASE_URL, FOUNDRY_MODEL/);
    try {
      serverEnv({ FOUNDRY_API_KEY: "secret-value" });
    } catch (e) {
      expect(String(e)).not.toContain("secret-value");
    }
  });
});

describe("ChatStore", () => {
  it("creates, saves, lists and deletes conversations", () => {
    const store = new ChatStore(":memory:");
    const a = store.create("First", new Date("2026-11-30T10:00:00Z"));
    const b = store.create("Second", new Date("2026-11-30T11:00:00Z"));
    store.save(a.id, [{ id: "u", role: "user", text: "hi", tools: [], createdAt: "" }], [{ role: "user", content: "hi" }], new Date("2026-11-30T12:00:00Z"));

    expect(store.list().map((c) => c.title)).toEqual(["First", "Second"]);
    expect(store.get(a.id)?.uiMessages[0]?.text).toBe("hi");
    expect(store.get(a.id)?.llmMessages).toEqual([{ role: "user", content: "hi" }]);
    expect(store.remove(b.id)).toBe(true);
    expect(store.remove(b.id)).toBe(false);
    expect(store.get("nope")).toBeUndefined();
  });

  it("derives short single-line titles", () => {
    expect(titleFrom("  What's the\nstatus  ")).toBe("What's the status");
    expect(titleFrom("x".repeat(100))).toHaveLength(58);
  });
});

describe("sign-in off (no APP_PASSWORD)", () => {
  it("is open to this machine only", async () => {
    const { authEnabled, isAuthenticated, isLoopbackHost } = await import("@/lib/auth");
    const saved = process.env.APP_PASSWORD;
    delete process.env.APP_PASSWORD;
    try {
      expect(authEnabled()).toBe(false);
      for (const h of ["localhost:3001", "127.0.0.1:3001", "[::1]:3001", "localhost"]) expect(isLoopbackHost(h), h).toBe(true);
      for (const h of ["example.com", "localhost.evil.com", "10.0.0.5:3001", "", null]) expect(isLoopbackHost(h), String(h)).toBe(false);
      const req = (method: string, headers: Record<string, string>) => ({ method, cookies: { get: () => undefined }, headers: { get: (n: string) => headers[n] ?? null } });
      const local = { host: "127.0.0.1:3001" };
      expect(await isAuthenticated(req("GET", local))).toBe(true);
      expect(await isAuthenticated(req("GET", { host: "chat.example.com" }))).toBe(false);
      // Behind a tunnel or proxy, even one that rewrites Host to localhost.
      expect(await isAuthenticated(req("GET", { ...local, "x-forwarded-for": "203.0.113.9" }))).toBe(false);
      expect(await isAuthenticated(req("GET", { ...local, "x-forwarded-for": "203.0.113.9, 127.0.0.1" }))).toBe(false);
      expect(await isAuthenticated(req("GET", { ...local, "x-forwarded-for": "::ffff:127.0.0.1", "x-forwarded-host": "127.0.0.1:3001" }))).toBe(true);
      expect(await isAuthenticated(req("GET", { ...local, "x-forwarded-host": "chat.example.com" }))).toBe(false);
      // Changes only from the app's own pages: other websites can't post to it.
      expect(await isAuthenticated(req("POST", { ...local, "sec-fetch-site": "same-origin" }))).toBe(true);
      expect(await isAuthenticated(req("POST", { ...local, "sec-fetch-site": "cross-site" }))).toBe(false);
      expect(await isAuthenticated(req("POST", { ...local, origin: "http://127.0.0.1:3001" }))).toBe(true);
      expect(await isAuthenticated(req("POST", { ...local, origin: "https://evil.example" }))).toBe(false);
      expect(await isAuthenticated(req("POST", local))).toBe(false);
    } finally {
      if (saved !== undefined) process.env.APP_PASSWORD = saved;
    }
  });

  it("is on as soon as APP_PASSWORD is set", async () => {
    const { authEnabled } = await import("@/lib/auth");
    expect(authEnabled({ APP_PASSWORD: "correct-horse" })).toBe(true);
  });
});
