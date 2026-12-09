/**
 * The trace of one answer: what the app really did, as spans. Built on the server, streamed to the browser,
 * saved with the conversation. Safe to import in the browser (no server code).
 *
 * Every value here passed the server's allow-list (lib/trace/allow.ts): names, counts, timings, templates.
 * Never record bodies, filled paths, raw vectors or anything the server mappers drop.
 */
export type SpanKind =
  | "question"
  | "llm"
  | "plan"
  | "rag.tool"
  | "rag.embed"
  | "rag.search"
  | "rag.rerank"
  | "rag.select"
  | "file.read"
  | "mcp.tool"
  | "api.endpoint"
  | "chart"
  | "confirm"
  | "answer";

export type SpanStatus = "running" | "ok" | "error" | "cancelled";
export type Fact = string | number | boolean | null;

export interface RagHit {
  /** S1, S2… the citation mark the answer uses. */
  id: string;
  document: string;
  section: string;
  pages?: number[];
  kind?: string;
  /** Final score (rerank score 0–1 when reranked). null when the search does not measure scores. */
  score: number | null;
  /** Rank before and after reranking (1 = first). */
  rankBefore?: number;
  rankAfter: number;
}

export interface TraceSpan {
  /** Unique within the turn. */
  id: string;
  parentId?: string;
  /** One answer = one trace: the assistant message id. */
  turnId: string;
  /** The tool call this span belongs to: the same id as the tool card. */
  callId?: string;
  kind: SpanKind;
  /** Short, plain words: "Searched the user guides". */
  label: string;
  /** Milliseconds from the start of the answer, measured on the server. */
  startMs: number;
  endMs?: number;
  status: SpanStatus;
  /** One sentence for the Simple level. */
  plain?: string;
  /** Details level: a few facts in plain names. */
  details?: Record<string, Fact>;
  /** Technical level: endpoint templates, collections, scores, timings. */
  technical?: Record<string, Fact | string[]>;
  /** rag.search: the passages found. */
  hits?: RagHit[];
  /** rag.select: the passages the answer cited. */
  used?: string[];
  /** false when the timing or status is not real (practice data, or not measured). */
  measured?: boolean;
  error?: { plain: string; code?: string };
}

export const MAX_SPANS_PER_TURN = 200;
