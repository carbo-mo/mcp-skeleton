/**
 * Score a document-search retriever on the test set.
 *
 *   npx tsx --env-file=apps/chat/.env.local packages/rag/eval/run.ts [--set golden.jsonl] [--retriever sqlite|sqlite-keywords] [--k 6]
 *
 * Metrics, on questions with status "ok" (grade-2 labels are "answers"):
 *   hit@k     share of questions with at least one answer in the top k
 *   recall@k  share of a question's answers found in the top k, averaged
 *   MRR@10    1 / rank of the first answer
 *   nDCG@k    graded (answer = 3, background = 1)
 * Results are saved to <EVAL_DIR>/results/<retriever>-<time>.json.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { DocIndex, type Embedder } from "../../../apps/chat/src/lib/rag/index";
import { EVAL_DIR, foundry, matches, pool, RAG_DB, ROOT, type Hit, type Label, type Question } from "./common";
import { grade } from "./judge";
import { docSearch } from "./setup";

const { values: args } = parseArgs({
  options: {
    set: { type: "string", default: existsSync(`${EVAL_DIR}/golden.jsonl`) ? "golden.jsonl" : "golden.draft.jsonl" },
    retriever: { type: "string", default: "sqlite" },
    k: { type: "string", default: "6" },
    depth: { type: "string", default: "10" },
    model: { type: "string" },
    judge: { type: "boolean", default: false },
  },
});
const K = Number(args.k);
const DEPTH = Number(args.depth);

export type Retriever = (query: string, limit: number) => Promise<Hit[]>;

function foundryEmbedder(): Embedder {
  const client = foundry();
  const model = process.env.FOUNDRY_EMBED_MODEL ?? "text-embedding-3-small";
  return {
    model,
    embed: async (texts) => {
      const res = await client.embeddings.create({ model, input: texts, encoding_format: "float" });
      return [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    },
  };
}

/** Today's SQLite search, on a copy of rag.db so the live index is never touched. */
function sqliteRetriever(withVectors: boolean): Retriever {
  const copy = `${EVAL_DIR}/baseline-rag.db`;
  copyFileSync(RAG_DB, copy);
  const index = new DocIndex(
    copy,
    [
      { dir: resolve(ROOT, process.env.DOCS_DIR ?? "servers/example/docs/upstream") },
      { dir: resolve(ROOT, "servers/example/docs"), only: ["endpoint-guide.md", "tool-catalogue.md", "api-mapping.md"] },
    ],
    withVectors ? foundryEmbedder() : undefined,
  );
  return async (query, limit) => (await index.search(query, limit)).hits;
}

/** The new Qdrant search, whole or in parts. */
function qdrantRetriever(opts: { rerank: boolean; retrievers?: ("dense" | "text" | "codes")[] }): Retriever {
  const s = docSearch({ model: args.model, rerank: opts.rerank });
  return async (query, limit) => (await s.search(query, { limit, rerank: opts.rerank, retrievers: opts.retrievers })).hits;
}

const RETRIEVERS: Record<string, () => Retriever> = {
  sqlite: () => sqliteRetriever(true),
  "sqlite-keywords": () => sqliteRetriever(false),
  qdrant: () => qdrantRetriever({ rerank: true }),
  "qdrant-hybrid": () => qdrantRetriever({ rerank: false }),
  "qdrant-dense": () => qdrantRetriever({ rerank: false, retrievers: ["dense"] }),
  "qdrant-bm25": () => qdrantRetriever({ rerank: false, retrievers: ["text", "codes"] }),
  "qdrant-dense-rerank": () => qdrantRetriever({ rerank: true, retrievers: ["dense"] }),
};

/** Labels added by --judge for passages the first pool never showed the grader. Kept apart from the reviewed set. */
const EXTRA = `${EVAL_DIR}/labels.extra.jsonl`;
function extraLabels(): Map<string, Label[]> {
  const m = new Map<string, Label[]>();
  if (!existsSync(EXTRA)) return m;
  for (const line of readFileSync(EXTRA, "utf8").split("\n").filter(Boolean)) {
    const { id, label } = JSON.parse(line) as { id: string; label: Label };
    m.set(id, [...(m.get(id) ?? []), label]);
  }
  return m;
}
/** Hits nobody graded yet for this question (graded-as-irrelevant ones are remembered too). */
const SEEN = `${EVAL_DIR}/labels.seen.jsonl`;
function seenKeys(): Set<string> {
  return new Set(existsSync(SEEN) ? readFileSync(SEEN, "utf8").split("\n").filter(Boolean) : []);
}
const hitKey = (id: string, h: Hit) => JSON.stringify([id, h.document, h.text.slice(0, 200)]);

export interface Scored {
  id: string;
  source: Question["source"];
  hit: number;
  recall: number;
  recallDepth: number;
  mrr: number;
  ndcg: number;
  firstAnswerRank: number | null;
}

export function score(q: Question, hits: Hit[], k = K): Scored {
  const answers = q.labels.filter((l) => l.grade === 2);
  // Each label earns credit once: a second passage from the same page adds nothing.
  const used = new Set<number>();
  const gradeAt = hits.map((h) => {
    const best = q.labels
      .map((l, i) => ({ l, i }))
      .filter(({ l, i }) => !used.has(i) && matches(h, l))
      .sort((a, b) => b.l.grade - a.l.grade)[0];
    if (!best) return 0;
    used.add(best.i);
    return best.l.grade;
  });
  const found = (n: number) => answers.filter((a) => hits.slice(0, n).some((h) => matches(h, a))).length;
  const first = gradeAt.findIndex((g) => g === 2);
  const gain = (g: number) => (g === 2 ? 3 : g === 1 ? 1 : 0);
  const dcg = gradeAt.slice(0, k).reduce((s, g, i) => s + gain(g) / Math.log2(i + 2), 0);
  const ideal = q.labels
    .map((l) => gain(l.grade))
    .sort((a, b) => b - a)
    .slice(0, k)
    .reduce((s, g, i) => s + g / Math.log2(i + 2), 0);
  return {
    id: q.id,
    source: q.source,
    hit: first >= 0 && first < k ? 1 : 0,
    recall: answers.length ? found(k) / answers.length : 0,
    recallDepth: answers.length ? found(DEPTH) / answers.length : 0,
    mrr: first >= 0 ? 1 / (first + 1) : 0,
    ndcg: ideal ? dcg / ideal : 0,
    firstAnswerRank: first >= 0 ? first + 1 : null,
  };
}

export function summarize(rows: Scored[]) {
  const avg = (f: (r: Scored) => number, rs = rows) => (rs.length ? rs.reduce((s, r) => s + f(r), 0) / rs.length : 0);
  const line = (rs: Scored[]) => ({
    n: rs.length,
    [`hit@${K}`]: avg((r) => r.hit, rs),
    [`recall@${K}`]: avg((r) => r.recall, rs),
    [`recall@${DEPTH}`]: avg((r) => r.recallDepth, rs),
    "MRR@10": avg((r) => r.mrr, rs),
    [`nDCG@${K}`]: avg((r) => r.ndcg, rs),
  });
  return { all: line(rows), chat: line(rows.filter((r) => r.source === "chat")), draft: line(rows.filter((r) => r.source === "draft")) };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("run.ts")) {
  const make = RETRIEVERS[args.retriever!];
  if (!make) throw new Error(`Unknown retriever ${args.retriever}. Known: ${Object.keys(RETRIEVERS).join(", ")}`);
  const questions = readFileSync(`${EVAL_DIR}/${args.set}`, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Question)
    .filter((q) => (q.status ?? "ok") === "ok" && q.labels.some((l) => l.grade === 2));
  const extra = extraLabels();
  for (const q of questions) q.labels = [...q.labels, ...(extra.get(q.id) ?? [])];
  const retrieve = make();
  await retrieve("warm up", 1); // first call syncs the index
  const started = Date.now();
  const results = await pool(questions, 4, async (q) => ({ q, hits: await retrieve(q.query, DEPTH) }));
  const ms = Math.round((Date.now() - started) / questions.length);
  if (args.judge) {
    // Grade passages this retriever found that no label covers, so new search isn't punished for finding new answers.
    const client = foundry();
    const seen = seenKeys();
    let added = 0;
    await pool(results, 3, async ({ q, hits }) => {
      const fresh = hits.filter((h) => !q.labels.some((l) => matches(h, l)) && !seen.has(hitKey(q.id, h)));
      if (!fresh.length) return;
      const labels = await grade(client, q, fresh.map((h, i) => ({ key: i, document: h.document, section: h.section, text: h.text })));
      for (const h of fresh) appendFileSync(SEEN, hitKey(q.id, h) + "\n", { mode: 0o600 });
      for (const label of labels) {
        appendFileSync(EXTRA, JSON.stringify({ id: q.id, label }) + "\n", { mode: 0o600 });
        q.labels.push(label);
        added++;
      }
    });
    console.log(`judge: ${added} new labels added to labels.extra.jsonl`);
  }
  const rows = results.map(({ q, hits }) => score(q, hits));
  const summary = summarize(rows);
  console.log(`retriever=${args.retriever}${args.model ? ` model=${args.model}` : ""} set=${args.set} questions=${questions.length} avg ${ms} ms/query (4 in parallel)`);
  console.table(Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([m, x]) => [m, m === "n" ? x : Number((x as number).toFixed(3))]))])));
  mkdirSync(`${EVAL_DIR}/results`, { recursive: true, mode: 0o700 });
  const file = `${EVAL_DIR}/results/${args.retriever}${args.model ? `-${args.model}` : ""}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify({ retriever: args.retriever, set: args.set, k: K, summary, rows }, null, 2), { mode: 0o600 });
  console.log(`saved ${file}`);
}
