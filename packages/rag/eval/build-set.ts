/**
 * Build the draft test set for document search.
 *
 *   npx tsx --env-file=apps/chat/.env.local packages/rag/eval/build-set.ts [--drafts 40] [--limit N]
 *
 * 1. Real questions: every distinct search_docs query in chat.db, with the person's message that led to it.
 * 2. Drafted questions: the Foundry model writes one realistic question per sampled guide passage.
 * 3. Candidates: top passages by keywords and by meaning from today's index (rag.db), plus the draft's source.
 * 4. The Foundry model grades every candidate (2 answers, 1 background, 0 not relevant) and quotes the evidence.
 *
 * Writes <EVAL_DIR>/golden.draft.jsonl and review.md. Review, then save the kept set as golden.jsonl.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { ftsQuery } from "../../../apps/chat/src/lib/rag/index";
import { askJson, CHAT_DB, EVAL_DIR, foundry, normalize, pool, RAG_DB, type Question } from "./common";
import { grade } from "./judge";

const { values: args } = parseArgs({ options: { drafts: { type: "string", default: "40" }, limit: { type: "string" } } });
const DRAFTS = Number(args.drafts);
const LIMIT = args.limit ? Number(args.limit) : Infinity;
const PER_MODE = 10;
const EMBED_MODEL = process.env.FOUNDRY_EMBED_MODEL ?? "text-embedding-3-small";

const client = foundry();
const rag = new DatabaseSync(RAG_DB, { readOnly: true });

interface Chunk {
  id: number;
  document: string;
  section: string;
  text: string;
}
const chunks = rag.prepare("SELECT id, document, section, text FROM chunks").all() as unknown as Chunk[];
const byId = new Map(chunks.map((c) => [c.id, c]));
const vectors = (rag.prepare("SELECT id, vector FROM chunks WHERE model = ?").all(EMBED_MODEL) as { id: number; vector: Uint8Array }[]).map(
  (r) => ({ id: r.id, v: new Float32Array(r.vector.buffer.slice(r.vector.byteOffset, r.vector.byteOffset + r.vector.byteLength)) }),
);

// ---------- 1. real questions ----------
function realQuestions(): Omit<Question, "id" | "labels">[] {
  const db = new DatabaseSync(CHAT_DB, { readOnly: true });
  const seen = new Set<string>();
  const perQuestion = new Map<string, number>();
  const out: Omit<Question, "id" | "labels">[] = [];
  for (const r of db.prepare("SELECT llm_messages FROM conversations ORDER BY created_at").all() as { llm_messages: string }[]) {
    let msgs: { role?: string; type?: string; name?: string; arguments?: string; content?: unknown }[];
    try {
      msgs = JSON.parse(r.llm_messages);
    } catch {
      continue;
    }
    let asked = "";
    for (const m of msgs) {
      if (m.role === "user") {
        const c = m.content;
        asked = typeof c === "string" ? c : Array.isArray(c) ? c.map((p: { text?: string }) => p.text ?? "").join(" ") : "";
        // Drop the attachment list the app appends and anything after it.
        asked = asked.replace(/\[Files attached[\s\S]*$/, "").replace(/\s+/g, " ").trim().slice(0, 400);
      }
      if (m.type !== "function_call" || m.name !== "search_docs") continue;
      let query = "";
      try {
        query = String(JSON.parse(m.arguments ?? "{}").query ?? "").trim();
      } catch {
        continue;
      }
      const qk = normalize(query);
      const ak = normalize(asked);
      if (!query || seen.has(qk) || (perQuestion.get(ak) ?? 0) >= 2) continue;
      seen.add(qk);
      perQuestion.set(ak, (perQuestion.get(ak) ?? 0) + 1);
      out.push({ source: "chat", question: asked || query, query });
    }
  }
  return out;
}

// ---------- 2. drafted questions ----------
const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["skip", "question", "query", "quote"],
  properties: {
    skip: { type: "boolean", description: "true if the passage has nothing a user would ask about (contents page, legal text, screenshots only)" },
    question: { type: "string" },
    query: { type: "string" },
    quote: { type: "string" },
  },
};

const DRAFT_INSTRUCTIONS = `You help build a test set for searching the product documentation.
Given one passage, write ONE realistic question that a user, support agent or developer would ask an assistant, whose answer is in this passage.
- Ask it the way a busy person would, in their words, not by copying headings. Do not mention "the passage" or page numbers.
- "query": the short keyword search an assistant would send to a document search tool for that question (4-12 words, field names allowed).
- "quote": an exact, contiguous span copied from the passage (20-200 characters) that answers the question.
- Set skip=true if the passage is a contents page, boilerplate, or too fragmentary to ask about.`;

function sampleForDrafts(n: number): Chunk[] {
  const eligible = chunks.filter((c) => !/\.json$/i.test(c.document) && c.text.length > 600);
  const docs = [...new Set(eligible.map((c) => c.document))];
  const perDoc = Math.max(1, Math.ceil(n / docs.length));
  // Deterministic spread: order each document's passages by a hash, take the first few.
  const h = (c: Chunk) => createHash("sha256").update(`${c.document}#${c.id}`).digest("hex");
  return docs.flatMap((d) => eligible.filter((c) => c.document === d).sort((a, b) => (h(a) < h(b) ? -1 : 1)).slice(0, perDoc)).slice(0, n);
}

async function draftQuestions(n: number): Promise<(Omit<Question, "id" | "labels"> & { from: Chunk; quote: string })[]> {
  const picked = sampleForDrafts(n);
  const drafted = await pool(picked, 4, async (c) => {
    const d = await askJson<{ skip: boolean; question: string; query: string; quote: string }>(
      client,
      "draft_question",
      DRAFT_SCHEMA,
      DRAFT_INSTRUCTIONS,
      `Document: ${c.document}\nSection: ${c.section}\n\n${c.text}`,
    );
    return d.skip ? undefined : { source: "draft" as const, question: d.question, query: d.query, from: c, quote: d.quote };
  });
  return drafted.filter((d): d is NonNullable<typeof d> => !!d);
}

// ---------- 3. candidates ----------
function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

const fts = rag.prepare("SELECT rowid AS id FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT ?");

async function candidates(texts: string[], extra?: Chunk): Promise<Chunk[]> {
  const ids = new Set<number>();
  if (extra) ids.add(extra.id);
  const emb = await client.embeddings.create({ model: EMBED_MODEL, input: texts, encoding_format: "float" });
  for (const [i, text] of texts.entries()) {
    const q = ftsQuery(text);
    if (q) for (const r of fts.all(q, PER_MODE) as { id: number }[]) ids.add(r.id);
    const v = emb.data.find((d) => d.index === i)!.embedding;
    vectors
      .map((r) => ({ id: r.id, s: cosine(v, r.v) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, PER_MODE)
      .forEach((r) => ids.add(r.id));
  }
  return [...ids].map((id) => byId.get(id)!).filter(Boolean);
}

// ---------- 4. grading ----------
const gradeChunks = (q: { question: string; query: string }, cands: Chunk[]) =>
  grade(client, q, cands.map((c) => ({ key: c.id, document: c.document, section: c.section, text: c.text })));

// ---------- run ----------
const real = realQuestions().slice(0, LIMIT);
console.error(`real questions: ${real.length}; drafting ${DRAFTS}…`);
const drafts = DRAFTS > 0 ? await draftQuestions(Math.min(DRAFTS, LIMIT)) : [];
console.error(`drafted: ${drafts.length}; grading…`);

const all = [...real.map((q) => ({ ...q, from: undefined as Chunk | undefined, quote: "" })), ...drafts];
let done = 0;
const graded = await pool(all, 3, async (q, i): Promise<Question> => {
  const cands = await candidates([q.query, q.question].filter((t, j, a) => t && a.indexOf(t) === j), q.from);
  const labels = await gradeChunks(q, cands);
  if (q.from && !labels.some((l) => l.locator === q.from!.section && l.document === q.from!.document)) {
    // The passage the question was written from always counts, with the drafter's quote.
    labels.unshift({ document: q.from.document, locator: q.from.section, quote: q.quote, grade: 2 });
  }
  if (++done % 10 === 0) console.error(`  ${done}/${all.length}`);
  return {
    id: `${q.source === "chat" ? "c" : "d"}${String(i + 1).padStart(3, "0")}`,
    source: q.source,
    question: q.question,
    query: q.query,
    labels,
    status: labels.some((l) => l.grade === 2) ? "ok" : "no-answer",
  };
});

writeFileSync(`${EVAL_DIR}/golden.draft.jsonl`, graded.map((q) => JSON.stringify(q)).join("\n") + "\n", { mode: 0o600 });

const md: string[] = [
  "# Document search test set: review",
  "",
  "For each question: is it a fair question, and do the ✅ passages really answer it? Note changes as `id: keep / drop / add <document> page N / remove <document> page N`.",
  "",
  `${graded.length} questions (${graded.filter((q) => q.source === "chat").length} from chat history, ${graded.filter((q) => q.source === "draft").length} drafted). ` +
    `${graded.filter((q) => q.status === "no-answer").length} have no answer in the docs (not scored).`,
  "",
];
for (const q of graded) {
  md.push(`## ${q.id} · ${q.source === "chat" ? "chat" : "drafted"}${q.status === "no-answer" ? " · no answer in docs" : ""}`, "");
  md.push(`**Question:** ${q.question}  `, `**Search:** \`${q.query}\``, "");
  for (const l of q.labels) md.push(`- ${l.grade === 2 ? "✅" : "➕"} ${l.document} — ${l.locator}${l.quote ? `: “${l.quote.replace(/\s+/g, " ")}”` : ""}`);
  md.push("");
}
writeFileSync(`${EVAL_DIR}/review.md`, md.join("\n"), { mode: 0o600 });
console.error(`wrote ${EVAL_DIR}/golden.draft.jsonl and review.md`);
