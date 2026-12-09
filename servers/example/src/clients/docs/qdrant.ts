import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { fromRoot, type ServerConfig } from "../../config.js";
import type { DocSearcher } from "./types.js";

const UPSTREAM = fileURLToPath(new URL("../../../docs/upstream", import.meta.url));
const GUIDES = fileURLToPath(new URL("../../../docs", import.meta.url));

/**
 * Document search on Qdrant (@mcp-skeleton/rag), loaded on first use. Unless RAG_SYNC=on it only reads the index:
 * the chat app keeps it in step with the docs folders. Text goes only to the configured Azure Foundry models.
 */
export function qdrantDocSearcher(cfg: ServerConfig): DocSearcher | undefined {
  if (!cfg.QDRANT_URL || !cfg.FOUNDRY_BASE_URL || !cfg.FOUNDRY_API_KEY || !cfg.FOUNDRY_EMBED_MODEL) return undefined;
  let ready: Promise<import("@mcp-skeleton/rag").DocSearch> | undefined;
  const open = () =>
    (ready ??= (async () => {
      const rag = await import("@mcp-skeleton/rag");
      const env = {
        FOUNDRY_BASE_URL: cfg.FOUNDRY_BASE_URL,
        FOUNDRY_API_KEY: cfg.FOUNDRY_API_KEY,
        FOUNDRY_EMBED_MODEL: cfg.FOUNDRY_EMBED_MODEL,
        FOUNDRY_RERANK_MODEL: cfg.FOUNDRY_RERANK_MODEL,
      };
      const settings = rag.foundrySettings(env)!;
      return new rag.DocSearch({
        sources: [
          { dir: cfg.DOCS_DIR ? fromRoot(cfg.DOCS_DIR) : UPSTREAM },
          { dir: GUIDES, only: ["endpoint-guide.md", "tool-catalogue.md", "api-mapping.md"], kind: "internal" },
        ],
        cachePath: cfg.RAG_SYNC === "on" ? fromRoot(cfg.RAG_CACHE_PATH ?? "data/rag-cache.db") : ":memory:",
        client: rag.qdrantClient({ QDRANT_URL: cfg.QDRANT_URL, QDRANT_API_KEY: cfg.QDRANT_API_KEY })!,
        embedder: rag.foundryEmbedder(settings),
        reranker: rag.foundryReranker(settings),
        autoSync: cfg.RAG_SYNC === "on",
      });
    })().catch((e) => {
      ready = undefined;
      throw e;
    }));
  return {
    search: async (query, opts) => {
      const r = await (await open()).search(query, { kinds: opts.kinds, limit: opts.limit });
      return { mode: r.mode, hits: r.hits.filter((h) => h.kind !== "attachment").map((h) => ({ document: h.document, kind: h.kind, section: h.section, pages: h.pages, text: h.text, score: h.score })) };
    },
  };
}
