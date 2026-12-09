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
