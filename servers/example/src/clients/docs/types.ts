/** What search_docs needs from document search. The Qdrant version and the mock both implement it. */
export type DocKind = "guide" | "api" | "internal";

export interface DocPassage {
  document: string;
  kind: string;
  section: string;
  pages: number[];
  text: string;
  score: number;
}

export interface DocSearcher {
  search(query: string, opts: { kinds?: DocKind[]; limit?: number }): Promise<{ mode: string; hits: DocPassage[] }>;
}
