/** Build a DocSearch for scripts, from apps/chat/.env.local, over the same folders the chat app indexes. */
import { resolve } from "node:path";
import { DocSearch, foundryEmbedder, foundryReranker, foundrySettings, qdrantClient } from "../src/index";
import { EVAL_DIR, ROOT } from "./common";

export function docSearch(opts: { model?: string; cachePath?: string; rerank?: boolean } = {}): DocSearch {
  const settings = foundrySettings();
  const client = qdrantClient();
  if (!settings || !client) throw new Error("Set FOUNDRY_* and QDRANT_URL (run with --env-file=apps/chat/.env.local).");
  return new DocSearch({
    sources: [
      { dir: resolve(ROOT, process.env.DOCS_DIR ?? "servers/example/docs/upstream") },
      { dir: resolve(ROOT, "servers/example/docs"), only: ["endpoint-guide.md", "tool-catalogue.md", "api-mapping.md"], kind: "internal" },
    ],
    cachePath: opts.cachePath ?? resolve(ROOT, "apps/chat", process.env.RAG_CACHE_PATH ?? "data/rag-cache.db"),
    client,
    embedder: foundryEmbedder(settings, opts.model ?? settings.embedModel),
    reranker: opts.rerank === false ? undefined : foundryReranker(settings),
    // Tuning knobs for evaluation runs.
    candidates: process.env.RAG_CANDIDATES ? Number(process.env.RAG_CANDIDATES) : undefined,
    fusion: process.env.RAG_FUSION === "dbsf" ? "dbsf" : undefined,
  });
}
export { EVAL_DIR };
