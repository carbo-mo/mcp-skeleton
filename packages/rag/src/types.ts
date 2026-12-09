/** What kind of source a passage comes from; search_docs can filter on it. */
export type DocKind = "guide" | "api" | "internal" | "attachment";

/** A piece of a read document, before chunking: a heading or a run of text, with the page it is on. */
export type Block =
  | { type: "heading"; level: number; text: string; page?: number }
  | { type: "text"; text: string; page?: number; /** Keep whole if it fits (tables, code, one API operation). */ atomic?: boolean };

/** One searchable passage. */
export interface Chunk {
  /** File name as people see it. */
  document: string;
  kind: DocKind;
  /** Headings above the passage, outermost first. */
  sectionPath: string[];
  /** Pages the passage spans (PDFs only). */
  pages: number[];
  /** Position in the document, from 0. */
  chunkNo: number;
  /** The passage as shown and quoted. */
  text: string;
}

/** Turns texts into vectors. */
export interface Embedder {
  model: string;
  dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

/** Orders candidate passages by how well they answer the query. Returns indexes into `documents`, best first. */
export interface Reranker {
  model: string;
  rerank(query: string, documents: string[], topN: number): Promise<{ index: number; score: number }[]>;
}

export interface DocHit {
  /** Stable id of the passage (Qdrant point id). */
  id: string;
  document: string;
  kind: DocKind;
  section: string;
  pages: number[];
  text: string;
  /** Rerank score (0-1) when reranked, otherwise the fusion score. */
  score: number;
  /** Rank (1 = first) and score after fusing the retrievers, before reranking. */
  fusedRank?: number;
  fusedScore?: number;
  /** Set for passages of a chat attachment. */
  attachmentId?: string;
}

export interface SearchOptions {
  limit?: number;
  kinds?: DocKind[];
  /** Also search this conversation's attachments. */
  conversationId?: string;
  /** Skip reranking (for evaluation). */
  rerank?: boolean;
  /** Which first-stage retrievers to use (for evaluation). Default: all. */
  retrievers?: ("dense" | "text" | "codes")[];
}

export interface DocSearchResult {
  mode: "hybrid+rerank" | "hybrid" | "keywords";
  hits: DocHit[];
  /** Documents that could not be read (scans, unsupported formats). */
  unreadable: string[];
  /** How the search ran, for the "how I got this answer" view. Names, counts and timings only. */
  diagnostics?: SearchDiagnostics;
}

export interface SearchDiagnostics {
  /** Qdrant collections searched. */
  collections: string[];
  /** Retrievers that ran: meaning (dense), keywords (text), exact codes. */
  retrievers: ("dense" | "text" | "codes")[];
  /** Candidates each retriever contributes before fusion. */
  prefetch: Record<"dense" | "text" | "codes", number>;
  fusion: "rrf" | "dbsf" | "none";
  /** Candidates kept per collection after fusion. */
  candidates: number;
  limit: number;
  filters: { kinds: string[]; conversationFiles: boolean };
  found: { docs: number; files: number };
  embedder: { model: string; dimensions: number | null; ok: boolean };
  reranker: { model: string; ran: boolean; failed: boolean; topN: number; floor: number; dropped: number } | null;
  /** Milliseconds. `syncMs` only when this search waited for an index sync. */
  timings: { syncMs?: number; embedMs: number; searchMs: number; rerankMs: number | null; totalMs: number };
}
