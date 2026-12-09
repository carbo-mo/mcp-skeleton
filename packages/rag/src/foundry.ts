import OpenAI from "openai";
import type { Embedder, Reranker } from "./types.js";

/** Settings read from the environment. Text goes only to the Azure Foundry endpoints named here. */
export interface FoundrySettings {
  baseURL: string;
  apiKey: string;
  embedModel: string;
  embedBaseURL?: string;
  embedApiKey?: string;
  rerankModel?: string;
  /** Default: https://<foundry host>/providers/cohere/v2/rerank */
  rerankURL?: string;
}

export function foundrySettings(env: Record<string, string | undefined> = process.env): FoundrySettings | undefined {
  const baseURL = env.FOUNDRY_EMBED_BASE_URL ?? env.FOUNDRY_BASE_URL;
  const apiKey = env.FOUNDRY_EMBED_API_KEY ?? env.FOUNDRY_API_KEY;
  if (!baseURL || !apiKey || !env.FOUNDRY_EMBED_MODEL) return undefined;
  return {
    baseURL: env.FOUNDRY_BASE_URL ?? baseURL,
    apiKey: env.FOUNDRY_API_KEY ?? apiKey,
    embedModel: env.FOUNDRY_EMBED_MODEL,
    embedBaseURL: baseURL,
    embedApiKey: apiKey,
    rerankModel: env.FOUNDRY_RERANK_MODEL || undefined,
    rerankURL: env.FOUNDRY_RERANK_URL || undefined,
  };
}

const KNOWN_DIMENSIONS: Record<string, number> = {
  "text-embedding-3-small": 1536,
  "text-embedding-3-large": 3072,
  "text-embedding-ada-002": 1536,
};

const BATCH = 64;

export function foundryEmbedder(s: FoundrySettings, model = s.embedModel): Embedder {
  const client = new OpenAI({ baseURL: s.embedBaseURL ?? s.baseURL, apiKey: s.embedApiKey ?? s.apiKey, maxRetries: 3, timeout: 60_000 });
  const embedder: Embedder = {
    model,
    dimensions: KNOWN_DIMENSIONS[model] ?? 0,
    embed: async (texts) => {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const batch = texts.slice(i, i + BATCH);
        const res = await client.embeddings.create({ model, input: batch, encoding_format: "float" });
        if (res.data.length !== batch.length) throw new Error("embedding count mismatch");
        out.push(...[...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding));
      }
      if (!embedder.dimensions && out[0]) embedder.dimensions = out[0].length;
      return out;
    },
  };
  return embedder;
}

/** Cohere Rerank deployed on Azure Foundry. */
export function foundryReranker(s: FoundrySettings): Reranker | undefined {
  if (!s.rerankModel) return undefined;
  const url = s.rerankURL ?? `${new URL(s.baseURL).origin}/providers/cohere/v2/rerank`;
  const model = s.rerankModel;
  return {
    model,
    rerank: async (query, documents, topN) => {
      if (!documents.length) return [];
      const res = await fetch(url, {
        method: "POST",
        headers: { "api-key": s.apiKey, "content-type": "application/json" },
        body: JSON.stringify({ model, query, documents, top_n: Math.min(topN, documents.length) }),
        signal: AbortSignal.timeout(20_000),
      });
      // Never pass the upstream body on: it may echo the documents.
      if (!res.ok) throw new Error(`rerank failed with HTTP ${res.status}`);
      const body = (await res.json()) as { results?: { index: number; relevance_score: number }[] };
      return (body.results ?? []).map((r) => ({ index: r.index, score: r.relevance_score }));
    },
  };
}
