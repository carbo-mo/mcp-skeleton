import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { loadConfig } from "@mcp-skeleton/core";

/**
 * Every setting comes from the environment (root .env, see .env.example). Nothing project-specific is
 * hard-coded: point API_BASE_URL at your API, pick API_AUTH and fill its variables.
 */

/** `FOO=` in a .env file means "not set". */
const blankAsUnset = <T extends z.ZodType>(inner: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), inner.optional());

const list = z.preprocess((v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : []), z.array(z.string()));

const schema = z
  .object({
    /** "mock": built-in sample data, no network. "http": the real API. */
    API_CLIENT: z.enum(["mock", "http"]).default("mock"),
    API_BASE_URL: z.url().default("https://jsonplaceholder.typicode.com"),
    /** Name of the upstream system in messages the model and users see, e.g. "Billing API". */
    API_NAME: z.string().trim().min(1).max(60).default("Example API"),
    API_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),

    /** How this server authenticates with the API. */
    API_AUTH: z.enum(["none", "bearer", "basic", "api_key", "oauth"]).default("none"),
    API_TOKEN: blankAsUnset(z.string()),
    API_USERNAME: blankAsUnset(z.string()),
    API_PASSWORD: blankAsUnset(z.string()),
    API_KEY_HEADER: z.string().trim().regex(/^[A-Za-z0-9-]{1,60}$/).default("X-API-Key"),
    API_KEY: blankAsUnset(z.string()),
    OAUTH_TOKEN_URL: blankAsUnset(z.url()),
    OAUTH_CLIENT_ID: blankAsUnset(z.string()),
    OAUTH_CLIENT_SECRET: blankAsUnset(z.string()),
    OAUTH_SCOPE: blankAsUnset(z.string()),

    /** Write tools (prepare_* / apply_*). Off unless switched on deliberately. */
    API_WRITES: z.enum(["on", "off"]).default("off"),
    /** Shared secret between this server and the interface where a person confirms changes. */
    WRITE_KEY: blankAsUnset(z.string().min(32)),
    /** Every request in the OpenAPI spec at API_SPEC_PATH, writes confirmed by a person. Needs API_WRITES=on. */
    API_FULL_ACCESS: z.enum(["on", "off"]).default("off"),
    API_SPEC_PATH: blankAsUnset(z.string().trim()),
    /** Comma-separated GET path templates that change state when read; they need Confirm too. */
    API_CONFIRM_GETS: list,

    AUDIT_LOG: z.enum(["on", "off"]).default("on"),

    // Document search (search_docs): only registered when Qdrant and a Foundry embedding model are configured.
    QDRANT_URL: blankAsUnset(z.url()),
    QDRANT_API_KEY: blankAsUnset(z.string()),
    FOUNDRY_BASE_URL: blankAsUnset(z.url()),
    FOUNDRY_API_KEY: blankAsUnset(z.string()),
    FOUNDRY_EMBED_MODEL: blankAsUnset(z.string().trim()),
    FOUNDRY_RERANK_MODEL: blankAsUnset(z.string().trim()),
    /** Folder of upstream docs (default docs/upstream next to this server). */
    DOCS_DIR: blankAsUnset(z.string().trim()),
    /** "on": this server keeps the index in step with the docs folders itself (when no chat app does it). */
    RAG_SYNC: z.enum(["on", "off"]).default("off"),
    RAG_CACHE_PATH: blankAsUnset(z.string().trim()),
  })
  .superRefine((c, ctx) => {
    const need = (ok: boolean, path: string, message: string) => ok || ctx.addIssue({ code: "custom", path: [path], message });
    if (c.API_CLIENT === "http") {
      need(c.API_AUTH !== "bearer" || !!c.API_TOKEN, "API_TOKEN", "required when API_AUTH=bearer");
      need(c.API_AUTH !== "basic" || (!!c.API_USERNAME && !!c.API_PASSWORD), "API_USERNAME", "API_USERNAME and API_PASSWORD are required when API_AUTH=basic");
      need(c.API_AUTH !== "api_key" || !!c.API_KEY, "API_KEY", "required when API_AUTH=api_key");
      need(c.API_AUTH !== "oauth" || (!!c.OAUTH_TOKEN_URL && !!c.OAUTH_CLIENT_ID && !!c.OAUTH_CLIENT_SECRET), "OAUTH_TOKEN_URL", "OAUTH_TOKEN_URL, OAUTH_CLIENT_ID and OAUTH_CLIENT_SECRET are required when API_AUTH=oauth");
    }
    const secure = (u: string | undefined) => !u || /^https:/i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(u);
    need(c.API_CLIENT === "mock" || c.API_AUTH === "none" || secure(c.API_BASE_URL), "API_BASE_URL", "must be https:// when API_AUTH sends credentials");
    need(c.API_AUTH !== "oauth" || secure(c.OAUTH_TOKEN_URL), "OAUTH_TOKEN_URL", "must be https://");
    need(c.API_WRITES === "off" || !!c.WRITE_KEY, "WRITE_KEY", "WRITE_KEY (32+ characters) is required when API_WRITES=on");
    need(c.API_FULL_ACCESS === "off" || c.API_WRITES === "on", "API_FULL_ACCESS", "API_FULL_ACCESS needs API_WRITES=on");
    need(c.API_FULL_ACCESS === "off" || !!c.API_SPEC_PATH, "API_SPEC_PATH", "required when API_FULL_ACCESS=on");
  });

export type ServerConfig = z.infer<typeof schema>;

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Paths in settings are absolute or relative to the repo root, wherever the server was started from. */
export const fromRoot = (p: string) => resolve(REPO_ROOT, p);

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return loadConfig(schema, env);
}
