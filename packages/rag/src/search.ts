import type { QdrantClient } from "@qdrant/js-client-rest";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { IndexCache, sha256 } from "./cache.js";
import { chunkBlocks, contextText, type ChunkOptions } from "./chunk.js";
import { PREFETCH, QdrantStore, pointId, retrieversFor, type Found, type Point, type Retriever } from "./qdrant.js";
import { READABLE, defaultKind, extensionOf, readDocument } from "./readers/index.js";
import { codes, searchable } from "./text.js";
import type { Block, Chunk, DocHit, DocKind, DocSearchResult, Embedder, Reranker, SearchDiagnostics, SearchOptions } from "./types.js";

/** Bump to re-read every file after changing a reader or the chunker. */
export const FORMAT = "q2";
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const STALE_MS = 5 * 60_000;

export interface DocSource {
  dir: string;
  /** Only these file names (default: every readable file in the folder, not recursive). */
  only?: string[];
  /** Kind for every file of this source (default: by file type). */
  kind?: DocKind;
}

export interface DocSearchConfig {
  sources: DocSource[];
  /** SQLite file for the embedding cache and the record of indexed files (durable storage). */
  cachePath: string;
  client: QdrantClient;
  embedder: Embedder;
  reranker?: Reranker;
  chunking?: ChunkOptions;
  /** Candidates passed to the reranker. */
  candidates?: number;
  /** Rerank scores below this are dropped (the best hit is always kept). */
  minScore?: number;
  /** How keyword and vector results are merged. Default RRF. */
  fusion?: "rrf" | "dbsf";
  /** Keep the index in step with the docs folders on search (default true). Off: only read what another process indexed. */
  autoSync?: boolean;
}

export interface SyncReport {
  indexed: string[];
  removed: string[];
  unreadable: string[];
}

export class DocSearch {
  readonly cache: IndexCache;
  readonly docs: QdrantStore;
  readonly attachments: QdrantStore;
  private syncing?: Promise<SyncReport>;
  private lastSync = 0;
  private unreadable: string[] = [];

  constructor(private readonly config: DocSearchConfig) {
    this.cache = new IndexCache(config.cachePath);
    this.docs = new QdrantStore(config.client, "docs", config.embedder.model, config.embedder.dimensions);
    this.attachments = new QdrantStore(config.client, "attachments", config.embedder.model, config.embedder.dimensions);
  }

  private files(): { path: string; document: string; kind?: DocKind }[] {
    return this.config.sources.flatMap(({ dir, only, kind }) => {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return [];
      }
      return names
        .filter((n) => !n.startsWith(".") && (!only || only.includes(n)))
        .map((n) => ({ path: resolve(join(dir, n)), document: n, kind }))
        .filter((f) => {
          try {
            const st = lstatSync(f.path);
            return st.isFile() && st.size <= MAX_FILE_BYTES;
          } catch {
            return false;
          }
        });
    });
  }

  /** Make the vectors for passages (cached by text) and keep the store's size in step with the model. */
  private async vectors(texts: string[]): Promise<number[][]> {
    const v = await this.cache.embed(this.config.embedder, texts);
    if (v[0]) {
      this.docs.setDimensions(v[0].length);
      this.attachments.setDimensions(v[0].length);
    }
    return v;
  }

  private async points(chunks: Chunk[], key: { path: string; fileHash: string; conversationId?: string; attachmentId?: string }): Promise<Point[]> {
    const ctx = chunks.map((c) => contextText(c));
    const vectors = await this.vectors(ctx);
    return chunks.map((c, i) => ({
      id: pointId(`${key.attachmentId ?? key.path}#${c.chunkNo}#${sha256(ctx[i]!)}`),
      vector: vectors[i]!,
      payload: {
        document: c.document,
        path: key.path,
        doc_id: sha256(key.attachmentId ?? key.path).slice(0, 32),
        kind: c.kind,
        section: c.sectionPath.join(" › "),
        section_path: c.sectionPath,
        pages: c.pages,
        chunk_no: c.chunkNo,
        text: c.text,
        search_text: searchable(ctx[i]!),
        codes: codes(ctx[i]!),
        file_hash: key.fileHash,
        ...(key.conversationId ? { conversation_id: key.conversationId } : {}),
        ...(key.attachmentId ? { attachment_id: key.attachmentId } : {}),
      },
    }));
  }

  /** Bring the shared collection in line with the docs folders. Only changed files are read again. */
  async sync(): Promise<SyncReport> {
    this.syncing ??= this.doSync().finally(() => {
      this.syncing = undefined;
      this.lastSync = Date.now();
    });
    return this.syncing;
  }

  private async doSync(): Promise<SyncReport> {
    const col = this.docs.name;
    const known = new Map(this.cache.files(col).map((f) => [f.path, f]));
    // If Qdrant lost its data (new instance, wiped disk), index everything again; embeddings come from the cache.
    if (known.size && (await this.docs.count()) === 0) {
      this.cache.dropCollection(col);
      known.clear();
    }
    const report: SyncReport = { indexed: [], removed: [], unreadable: [] };
    const seen = new Set<string>();
    for (const f of this.files()) {
      seen.add(f.path);
      const bytes = new Uint8Array(readFileSync(f.path));
      const hash = sha256(bytes);
      const before = known.get(f.path);
      if (before && before.hash === hash && before.format === FORMAT) {
        if (!before.readable) report.unreadable.push(f.document);
        continue;
      }
      let blocks: Block[] | undefined;
      try {
        blocks = READABLE.includes(extensionOf(f.document)) ? await readDocument(f.document, bytes) : undefined;
      } catch {
        blocks = undefined;
      }
      const chunks = blocks?.length ? chunkBlocks(blocks, f.document, f.kind ?? defaultKind(f.document, blocks), this.config.chunking) : [];
      const points = chunks.length ? await this.points(chunks, { path: f.path, fileHash: hash }) : [];
      await this.docs.deleteWhere("path", f.path);
      if (points.length) await this.docs.upsert(points);
      this.cache.saveFile({ collection: col, path: f.path, hash, format: FORMAT, chunks: points.length, readable: points.length > 0 });
      if (points.length) report.indexed.push(f.document);
      else report.unreadable.push(f.document);
    }
    for (const path of known.keys()) {
      if (seen.has(path)) continue;
      await this.docs.deleteWhere("path", path);
      this.cache.dropFile(col, path);
      report.removed.push(path.split("/").pop()!);
    }
    this.unreadable = report.unreadable;
    return report;
  }

  /** Index one chat attachment for its conversation. Returns the number of passages. */
  async indexAttachment(a: { conversationId: string; attachmentId: string; name: string; bytes?: Uint8Array; blocks?: Block[] }): Promise<number> {
    const blocks = a.blocks ?? (a.bytes ? await readDocument(a.name, a.bytes) : undefined);
    await this.attachments.deleteWhere("attachment_id", a.attachmentId);
    if (!blocks?.length) return 0;
    const chunks = chunkBlocks(blocks, a.name, "attachment", this.config.chunking);
    const points = await this.points(chunks, {
      path: `attachment:${a.attachmentId}`,
      fileHash: a.bytes ? sha256(a.bytes) : "",
      conversationId: a.conversationId,
      attachmentId: a.attachmentId,
    });
    await this.attachments.upsert(points);
    return points.length;
  }

  /** Is this attachment in the index? (Qdrant's local disk is wiped when App Service restarts.) */
  async hasAttachment(attachmentId: string): Promise<boolean> {
    return (await this.attachments.countWhere("attachment_id", attachmentId)) > 0;
  }

  async deleteAttachment(attachmentId: string): Promise<void> {
    await this.attachments.deleteWhere("attachment_id", attachmentId);
  }

  async deleteConversation(conversationId: string): Promise<void> {
    await this.attachments.deleteWhere("conversation_id", conversationId);
  }

  private toHit(f: Found): DocHit {
    const p = f.payload;
    return {
      id: f.id,
      document: p.document,
      kind: p.kind,
      section: p.section || (p.pages.length ? `Page ${p.pages[0]}` : ""),
      pages: p.pages,
      text: p.text,
      score: f.score,
      ...(p.attachment_id ? { attachmentId: p.attachment_id } : {}),
    };
  }

  async search(query: string, opts: SearchOptions = {}): Promise<DocSearchResult> {
    const t0 = performance.now();
    const since = (t: number) => Math.round(performance.now() - t);
    let syncMs: number | undefined;
    if (this.config.autoSync !== false) {
      if (!this.lastSync) {
        await this.sync();
        syncMs = since(t0);
      } else if (Date.now() - this.lastSync > STALE_MS) void this.sync().catch(() => undefined);
    }

    const limit = opts.limit ?? 6;
    const candidates = Math.max(limit, this.config.candidates ?? 30);
    const tEmbed = performance.now();
    let vector: number[] | undefined;
    try {
      [vector] = await this.config.embedder.embed([query]);
    } catch {
      vector = undefined; // keywords still work
    }
    const embedMs = since(tEmbed);
    const q = {
      vector,
      text: searchable(query),
      codes: codes(query),
      kinds: opts.kinds?.filter((k) => k !== "attachment"),
      conversationId: opts.conversationId,
      limit: candidates,
      retrievers: opts.retrievers as Retriever[] | undefined,
      fusion: this.config.fusion,
    };
    const wantDocs = !opts.kinds?.length || opts.kinds.some((k) => k !== "attachment");
    const wantFiles = !!opts.conversationId && (!opts.kinds?.length || opts.kinds.includes("attachment"));
    const tSearch = performance.now();
    const [docs, files] = await Promise.all([wantDocs ? this.docs.query(q) : [], wantFiles ? this.attachments.query({ ...q, kinds: undefined }) : []]);
    const searchMs = since(tSearch);
    // Interleave the two lists by rank before reranking, so neither crowds the other out.
    const merged: Found[] = [];
    for (let i = 0; i < Math.max(docs.length, files.length); i++) {
      if (files[i]) merged.push(files[i]!);
      if (docs[i]) merged.push(docs[i]!);
    }
    let hits = merged.map((f, i) => ({ ...this.toHit(f), fusedRank: i + 1, fusedScore: f.score }));
    let mode: DocSearchResult["mode"] = vector ? "hybrid" : "keywords";
    const retrievers = retrieversFor(q);

    let reranker: SearchDiagnostics["reranker"] = null;
    let rerankMs: number | null = null;
    if (this.config.reranker && opts.rerank !== false && hits.length > 1) {
      const topN = Math.min(hits.length, limit * 2);
      const floor = this.config.minScore ?? 0;
      reranker = { model: this.config.reranker.model, ran: false, failed: false, topN, floor, dropped: 0 };
      const tRerank = performance.now();
      try {
        const ranked = await this.config.reranker.rerank(
          query,
          hits.map((h) => contextText({ document: h.document, sectionPath: h.section ? h.section.split(" › ") : [], pages: h.pages, text: h.text })),
          topN,
        );
        const kept = ranked.filter((r, i) => i === 0 || r.score >= floor);
        reranker.dropped = ranked.length - kept.length;
        hits = kept.map((r) => ({ ...hits[r.index]!, score: r.score }));
        reranker.ran = true;
        mode = vector ? "hybrid+rerank" : "keywords";
      } catch {
        reranker.failed = true; // Fall back to the fused order.
      }
      rerankMs = since(tRerank);
    }
    const diagnostics: SearchDiagnostics = {
      collections: [...(wantDocs ? [this.docs.name] : []), ...(wantFiles ? [this.attachments.name] : [])],
      retrievers,
      prefetch: { ...PREFETCH },
      fusion: retrievers.length > 1 ? (this.config.fusion ?? "rrf") : "none",
      candidates,
      limit,
      filters: { kinds: q.kinds ?? [], conversationFiles: wantFiles },
      found: { docs: docs.length, files: files.length },
      embedder: { model: this.config.embedder.model, dimensions: vector?.length ?? (this.config.embedder.dimensions || null), ok: !!vector },
      reranker,
      timings: { ...(syncMs === undefined ? {} : { syncMs }), embedMs, searchMs, rerankMs, totalMs: since(t0) },
    };
    return { mode, hits: hits.slice(0, limit), unreadable: this.unreadable, diagnostics };
  }

  close(): void {
    this.cache.close();
  }
}
