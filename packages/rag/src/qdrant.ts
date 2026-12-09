import { QdrantClient } from "@qdrant/js-client-rest";
import { sha256 } from "./cache.js";
import type { DocKind } from "./types.js";

/** What each Qdrant point carries. `text` is shown; `search_text` and `codes` are only for BM25. */
export interface PointPayload {
  document: string;
  path: string;
  doc_id: string;
  kind: DocKind;
  section: string;
  section_path: string[];
  pages: number[];
  chunk_no: number;
  text: string;
  search_text: string;
  codes: string;
  file_hash: string;
  conversation_id?: string;
  attachment_id?: string;
}

export interface Point {
  id: string;
  vector: number[];
  payload: PointPayload;
}

export interface Found {
  id: string;
  score: number;
  payload: PointPayload;
}

export type Retriever = "dense" | "text" | "codes";

/** Candidates each retriever contributes before fusion, unless a query says otherwise. */
export const PREFETCH: Record<Retriever, number> = { dense: 40, text: 40, codes: 20 };

/** Which retrievers a query runs: a retriever needs its input (a vector, words, codes). */
export function retrieversFor(q: Pick<QueryInput, "vector" | "text" | "codes" | "retrievers">): Retriever[] {
  const use = new Set(q.retrievers ?? ["dense", "text", "codes"]);
  return (["dense", "text", "codes"] as const).filter((r) => use.has(r) && (r === "dense" ? !!q.vector : (r === "text" ? q.text : q.codes).trim() !== ""));
}

export interface QueryInput {
  vector?: number[];
  text: string;
  codes: string;
  kinds?: DocKind[];
  conversationId?: string;
  limit: number;
  /** Candidates each retriever contributes before fusion. */
  prefetch?: Partial<Record<Retriever, number>>;
  retrievers?: Retriever[];
  /** How the retrievers' lists are merged. */
  fusion?: "rrf" | "dbsf";
}

/** A deterministic UUID from any string, so re-indexing the same passage overwrites it. */
export function pointId(key: string): string {
  const h = sha256(key);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const collectionSlug = (model: string) => model.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function qdrantClient(env: Record<string, string | undefined> = process.env): QdrantClient | undefined {
  if (!env.QDRANT_URL) return undefined;
  return new QdrantClient({ url: env.QDRANT_URL, apiKey: env.QDRANT_API_KEY || undefined, checkCompatibility: false, timeout: 30_000 });
}

/**
 * One collection: dense vectors from one embedding model, plus BM25 full-text indexes on `search_text`
 * (English stemming and stopwords) and `codes` (exact tokens: codes, numbers, field names).
 * The model is part of the name, so two models can be compared side by side.
 */
export class QdrantStore {
  readonly name: string;
  private ready = false;

  constructor(
    private readonly client: QdrantClient,
    readonly base: "docs" | "attachments",
    readonly model: string,
    private dimensions: number,
  ) {
    this.name = `${base}__${collectionSlug(model)}`;
  }

  setDimensions(n: number): void {
    this.dimensions = n;
  }

  async exists(): Promise<boolean> {
    return (await this.client.collectionExists(this.name)).exists;
  }

  async ensure(): Promise<void> {
    if (this.ready) return;
    if (!(await this.exists())) {
      if (!this.dimensions) throw new Error("embedding dimensions unknown");
      await this.client.createCollection(this.name, {
        vectors: { dense: { size: this.dimensions, distance: "Cosine" } },
        on_disk_payload: true,
      });
      const keyword = (field: string, tenant = false) =>
        this.client.createPayloadIndex(this.name, { field_name: field, field_schema: tenant ? { type: "keyword", is_tenant: true } : "keyword", wait: true });
      await keyword("kind");
      await keyword("doc_id");
      await keyword("path");
      await this.client.createPayloadIndex(this.name, { field_name: "chunk_no", field_schema: "integer", wait: true });
      if (this.base === "attachments") {
        await keyword("conversation_id", true);
        await keyword("attachment_id");
      }
      await this.client.createPayloadIndex(this.name, {
        field_name: "search_text",
        field_schema: {
          type: "text",
          tokenizer: "word",
          lowercase: true,
          ascii_folding: true,
          stemmer: { type: "snowball", language: "english" },
          stopwords: "english",
          scoring: { type: "bm25" },
        },
        wait: true,
      });
      await this.client.createPayloadIndex(this.name, {
        field_name: "codes",
        field_schema: { type: "text", tokenizer: "whitespace", lowercase: true, scoring: { type: "bm25" } },
        wait: true,
      });
    }
    this.ready = true;
  }

  async upsert(points: Point[]): Promise<void> {
    await this.ensure();
    for (let i = 0; i < points.length; i += 128) {
      await this.client.upsert(this.name, {
        wait: true,
        points: points.slice(i, i + 128).map((p) => ({ id: p.id, vector: { dense: p.vector }, payload: p.payload as unknown as Record<string, unknown> })),
      });
    }
  }

  async deleteWhere(key: "path" | "conversation_id" | "attachment_id", value: string): Promise<void> {
    if (!(await this.exists())) return;
    await this.client.delete(this.name, { wait: true, filter: { must: [{ key, match: { value } }] } });
  }

  async countWhere(key: "path" | "conversation_id" | "attachment_id", value: string): Promise<number> {
    if (!(await this.exists())) return 0;
    return (await this.client.count(this.name, { exact: true, filter: { must: [{ key, match: { value } }] } })).count;
  }

  async count(): Promise<number> {
    if (!(await this.exists())) return 0;
    return (await this.client.count(this.name, { exact: true })).count;
  }

  async drop(): Promise<void> {
    if (await this.exists()) await this.client.deleteCollection(this.name);
    this.ready = false;
  }

  /** Hybrid search: dense + BM25 text + BM25 codes, fused with RRF. */
  async query(q: QueryInput): Promise<Found[]> {
    if (!(await this.exists())) return [];
    const must: { key: string; match: { any: string[] } | { value: string } }[] = [];
    if (q.kinds?.length) must.push({ key: "kind", match: { any: q.kinds } });
    if (this.base === "attachments") {
      if (!q.conversationId) return [];
      must.push({ key: "conversation_id", match: { value: q.conversationId } });
    }
    const filter = must.length ? { must } : undefined;
    const use = new Set(q.retrievers ?? ["dense", "text", "codes"]);
    const n = { ...PREFETCH, ...q.prefetch };
    const prefetch: Record<string, unknown>[] = [];
    if (use.has("dense") && q.vector) prefetch.push({ query: q.vector, using: "dense", limit: n.dense, filter });
    if (use.has("text") && q.text.trim()) prefetch.push({ query: { text: q.text }, using: "search_text", limit: n.text, filter });
    if (use.has("codes") && q.codes.trim()) prefetch.push({ query: { text: q.codes }, using: "codes", limit: n.codes, filter });
    if (!prefetch.length) return [];
    const res =
      prefetch.length === 1
        ? await this.client.query(this.name, { ...(prefetch[0] as object), limit: q.limit, with_payload: true } as never)
        : await this.client.query(this.name, { prefetch: prefetch as never, query: { fusion: q.fusion ?? "rrf" }, limit: q.limit, with_payload: true });
    return res.points.map((p) => ({ id: String(p.id), score: p.score, payload: p.payload as unknown as PointPayload }));
  }

  /** Neighbouring passages of one document (for small-to-big context). */
  async neighbours(docId: string, chunkNos: number[]): Promise<Found[]> {
    if (!chunkNos.length) return [];
    const res = await this.client.scroll(this.name, {
      filter: { must: [{ key: "doc_id", match: { value: docId } }, { key: "chunk_no", match: { any: chunkNos } }] },
      limit: chunkNos.length,
      with_payload: true,
      with_vector: false,
    });
    return res.points.map((p) => ({ id: String(p.id), score: 0, payload: p.payload as unknown as PointPayload }));
  }

  async snapshot(): Promise<string | undefined> {
    if (!(await this.exists())) return undefined;
    const s = await this.client.createSnapshot(this.name, { wait: true });
    return s?.name;
  }
}
