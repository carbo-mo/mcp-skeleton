import { z } from "zod";

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const schema = z.object({
  /** Azure AI Foundry / Azure OpenAI v1 endpoint, e.g. https://<resource>.openai.azure.com/openai/v1/ */
  FOUNDRY_BASE_URL: z.url(),
  FOUNDRY_API_KEY: z.string().min(1),
  /** Deployment name of the chat model in Foundry. */
  FOUNDRY_MODEL: z.string().min(1),
  MCP_URL: z.url().default("http://127.0.0.1:8001/mcp"),
  /** Deployment name of an embedding model. Blank: document search uses keywords only. */
  FOUNDRY_EMBED_MODEL: z.string().trim().optional(),
  /** Only when the embedding model is in another Foundry resource. Set both or neither. */
  FOUNDRY_EMBED_BASE_URL: z.preprocess(blank, z.url().optional()),
  FOUNDRY_EMBED_API_KEY: z.preprocess(blank, z.string().optional()),
  RAG_DB_PATH: z.string().min(1).default("./data/rag.db"),
  // Document search: "sqlite" (older index) or "qdrant" (hybrid search + rerank, docs/plans/qdrant-rag.md).
  RAG_BACKEND: z.enum(["sqlite", "qdrant"]).default("sqlite"),
  QDRANT_URL: z.preprocess(blank, z.url().optional()),
  QDRANT_API_KEY: z.preprocess(blank, z.string().optional()),
  FOUNDRY_RERANK_MODEL: z.preprocess(blank, z.string().optional()),
  RAG_CACHE_PATH: z.string().min(1).default("./data/rag-cache.db"),
  CHAT_DB_PATH: z.string().min(1).default("./data/chat.db"),
  /** IANA time zone for "today" in the prompt (read by config/app.ts); checked here so a typo fails at start-up. */
  APP_TIMEZONE: z.preprocess(blank, z.string().refine(validTimeZone).optional()),
});

export type ServerEnv = z.infer<typeof schema>;

export class ConfigError extends Error {}

/** Validate server-side settings. The error names missing/invalid variables but never echoes values. */
export function serverEnv(env: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
    throw new ConfigError(`Chat app is not configured: set ${names.join(", ")} in apps/chat/.env.local`);
  }
  const d = parsed.data;
  // Never send one resource's key to the other resource.
  if (!!d.FOUNDRY_EMBED_BASE_URL !== !!d.FOUNDRY_EMBED_API_KEY) {
    throw new ConfigError("Set both FOUNDRY_EMBED_BASE_URL and FOUNDRY_EMBED_API_KEY in apps/chat/.env.local, or neither");
  }
  return {
    ...d,
    FOUNDRY_BASE_URL: normalizeFoundryUrl(d.FOUNDRY_BASE_URL),
    FOUNDRY_EMBED_BASE_URL: d.FOUNDRY_EMBED_BASE_URL && normalizeFoundryUrl(d.FOUNDRY_EMBED_BASE_URL),
  };
}

/** Accept either the resource root or the full v1 URL; always return ".../openai/v1/". */
export function normalizeFoundryUrl(raw: string): string {
  const url = new URL(raw);
  let path = url.pathname.replace(/\/+$/, "");
  if (/\/openai\/deployments/.test(path)) {
    throw new ConfigError("FOUNDRY_BASE_URL must be the resource endpoint (…/openai/v1/), not a deployments URL");
  }
  if (!path.endsWith("/openai/v1")) path = `${path}/openai/v1`;
  url.pathname = `${path}/`;
  url.search = "";
  return url.toString();
}
