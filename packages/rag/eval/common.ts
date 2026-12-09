/**
 * Shared pieces of the document-search test set (phase 0 of docs/plans/qdrant-rag.md).
 *
 * The set is confidential (it quotes upstream docs): it lives in RAG_EVAL_DIR, default apps/chat/data/rag-eval
 * (git-ignored). Text goes only to the Azure Foundry models configured in apps/chat/.env.local.
 */
import OpenAI from "openai";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../../..");
export const EVAL_DIR = resolve(process.env.RAG_EVAL_DIR ?? `${ROOT}/apps/chat/data/rag-eval`);
export const CHAT_DB = resolve(ROOT, "apps/chat", process.env.CHAT_DB_PATH ?? "data/chat.db");
export const RAG_DB = resolve(ROOT, "apps/chat", process.env.RAG_DB_PATH ?? "data/rag.db");
mkdirSync(EVAL_DIR, { recursive: true, mode: 0o700 });

/** Where the answer to a question is. Matched by quote first, so labels survive a change of chunking. */
export interface Label {
  document: string;
  /** "Page 12" for PDFs, otherwise the section heading or API operation. */
  locator: string;
  /** Exact words from the passage that answer (part of) the question. */
  quote: string;
  /** 2 = answers the question, 1 = useful background. */
  grade: 1 | 2;
}

export interface Question {
  id: string;
  source: "chat" | "draft";
  /** What the person asked. */
  question: string;
  /** What the assistant sent to search_docs: this is what the retriever sees. */
  query: string;
  labels: Label[];
  /** Set by review: dropped questions stay in the file but are not scored. */
  status?: "ok" | "dropped" | "no-answer";
  note?: string;
}

export interface Hit {
  document: string;
  section: string;
  text: string;
  /** Pages the passage spans, when the retriever knows them. */
  pages?: number[];
}

export function foundry(): OpenAI {
  const baseURL = process.env.FOUNDRY_BASE_URL;
  const apiKey = process.env.FOUNDRY_API_KEY;
  if (!baseURL || !apiKey) throw new Error("FOUNDRY_BASE_URL and FOUNDRY_API_KEY are required (run with --env-file=apps/chat/.env.local).");
  return new OpenAI({ baseURL, apiKey, maxRetries: 3, timeout: 180_000 });
}

export const JUDGE_MODEL = process.env.RAG_EVAL_MODEL ?? process.env.FOUNDRY_MODEL ?? "gpt-6.1-sol";

/** Ask the Foundry model for JSON that matches `schema`. */
export async function askJson<T>(client: OpenAI, name: string, schema: object, instructions: string, input: string): Promise<T> {
  const res = await client.responses.create({
    model: JUDGE_MODEL,
    instructions,
    input,
    text: { format: { type: "json_schema", name, schema: schema as Record<string, unknown>, strict: true } },
  });
  return JSON.parse(res.output_text) as T;
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function pageOf(locator: string): number | undefined {
  const m = /^Page (\d+)$/.exec(locator);
  return m ? Number(m[1]) : undefined;
}

/** Does this retrieved passage contain the label's evidence? */
export function matches(hit: Hit, label: Label): boolean {
  if (hit.document !== label.document) return false;
  const quote = normalize(label.quote);
  if (quote.length >= 12 && normalize(hit.text).includes(quote.slice(0, 160))) return true;
  const page = pageOf(label.locator);
  if (page !== undefined) {
    if (hit.pages?.includes(page)) return true;
    return pageOf(hit.section) === page;
  }
  // Old and new indexes write heading paths with different separators (" > " vs " › ").
  return normalize(hit.section) === normalize(label.locator);
}

/** Run `fn` over `items` with at most `n` at a time. */
export async function pool<T, R>(items: T[], n: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}
