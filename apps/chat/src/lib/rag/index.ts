import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { extractChunks, type Chunk } from "./extract";

/** Turns texts into vectors. Optional: without it, search is keywords only. */
export interface Embedder {
  model: string;
  embed(texts: string[]): Promise<number[][]>;
}

export interface DocSource {
  dir: string;
  /** Only these files; all files in the folder when omitted. */
  only?: string[];
}

export interface DocHit {
  document: string;
  section: string;
  text: string;
}

export interface DocSearchResult {
  mode: "keywords" | "keywords+meaning";
  hits: DocHit[];
  /** Files that exist but cannot be searched. */
  unreadable: string[];
}

const RRF = 60;
const CANDIDATES = 30;
const EMBED_BATCH = 64;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const FORMAT = "2"; // bump to re-read every file after changing extraction

const STOP = new Set(
  "a an and are as at be by can do does for from get how i in is it me of on or that the this to use what when where which who why with you".split(" "),
);

/** User words become quoted FTS terms, so FTS operators in a query have no effect. */
export function ftsQuery(query: string): string | undefined {
  const words = query.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = [...new Set(words.map((w) => w.toLowerCase()).filter((w) => w.length > 1 && !STOP.has(w)))].slice(0, 24);
  return terms.length ? terms.map((t) => `"${t}"`).join(" OR ") : undefined;
}

/** Add the separate words of camelCase and snake_case names, so "clearing file" finds clearingFileNumber. */
export function searchable(text: string): string {
  const extra = new Set<string>();
  for (const w of text.match(/[A-Za-z_]{6,}/g) ?? []) {
    const parts = w.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
    if (parts !== w) extra.add(parts);
  }
  return extra.size ? `${text}\n${[...extra].join(" ")}` : text;
}

const toBlob = (v: number[]) => new Uint8Array(new Float32Array(v).buffer);
const fromBlob = (b: Uint8Array) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return -1;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! ** 2;
    nb += b[i]! ** 2;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : -1;
}

export class DocIndex {
  private db: DatabaseSync;
  private syncing?: Promise<string[]>;

  constructor(
    path: string,
    private readonly sources: DocSource[],
    private readonly embedder?: Embedder,
  ) {
    const { DatabaseSync: Db } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const file = path === ":memory:" ? path : resolve(/*turbopackIgnore: true*/ path);
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o750 });
    this.db = new Db(file);
    // Holds confidential text: readable by this user only.
    if (file !== ":memory:") chmodSync(file, 0o600);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, readable INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY, path TEXT NOT NULL, document TEXT NOT NULL, section TEXT NOT NULL, text TEXT NOT NULL,
        model TEXT, vector BLOB
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(body, tokenize = 'porter unicode61');
    `);
  }

  /** Bring the index in line with the folders. Concurrent callers share one run. */
  sync(): Promise<string[]> {
    this.syncing ??= this.doSync().finally(() => (this.syncing = undefined));
    return this.syncing;
  }

  private list(): { path: string; document: string }[] {
    return this.sources.flatMap(({ dir, only }) => {
      if (!existsSync(dir)) return [];
      return readdirSync(dir)
        .filter((n) => !n.startsWith(".") && (!only || only.includes(n)))
        .map((document) => ({ path: join(dir, document), document }))
        .filter(({ path }) => {
          // lstat: never follow a symlink out of the folder.
          const st = lstatSync(path);
          return st.isFile() && st.size <= MAX_FILE_BYTES;
        });
    });
  }

  private async doSync(): Promise<string[]> {
    const files = this.list();
    const known = new Map(
      (this.db.prepare("SELECT path, hash, readable FROM files").all() as { path: string; hash: string; readable: number }[]).map((r) => [r.path, r]),
    );
    for (const path of known.keys()) if (!files.some((f) => f.path === path)) this.remove(path);

    const unreadable: string[] = [];
    for (const f of files) {
      const bytes = readFileSync(f.path);
      const hash = createHash("sha256").update(FORMAT).update(bytes).digest("hex");
      const old = known.get(f.path);
      if (old?.hash === hash) {
        if (!old.readable) unreadable.push(f.document);
        continue;
      }
      let chunks: Chunk[] | undefined;
      try {
        chunks = await extractChunks(f.document, bytes);
      } catch (err) {
        console.error(`[rag] could not read ${f.document}: ${err instanceof Error ? err.name : "error"}`);
      }
      this.store(f, hash, chunks ?? []);
      if (!chunks?.length) unreadable.push(f.document);
    }
    await this.embedMissing();
    return unreadable;
  }

  private transaction(fn: () => void): void {
    this.db.exec("BEGIN");
    try {
      fn();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private deleteRows(path: string): void {
    this.db.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE path = ?)").run(path);
    this.db.prepare("DELETE FROM chunks WHERE path = ?").run(path);
    this.db.prepare("DELETE FROM files WHERE path = ?").run(path);
  }

  private remove(path: string): void {
    this.transaction(() => this.deleteRows(path));
  }

  private store(f: { path: string; document: string }, hash: string, chunks: Chunk[]): void {
    this.transaction(() => {
      this.deleteRows(f.path);
      const add = this.db.prepare("INSERT INTO chunks (path, document, section, text) VALUES (?, ?, ?, ?)");
      const addFts = this.db.prepare("INSERT INTO chunks_fts (rowid, body) VALUES (?, ?)");
      for (const c of chunks) {
        const { lastInsertRowid } = add.run(f.path, f.document, c.section, c.text);
        addFts.run(lastInsertRowid, searchable(`${f.document}\n${c.section}\n${c.text}`));
      }
      this.db.prepare("INSERT INTO files (path, hash, readable) VALUES (?, ?, ?)").run(f.path, hash, chunks.length ? 1 : 0);
    });
  }

  private async embedMissing(): Promise<void> {
    if (!this.embedder) return;
    const rows = this.db
      .prepare("SELECT id, section, text FROM chunks WHERE model IS NULL OR model <> ?")
      .all(this.embedder.model) as { id: number; section: string; text: string }[];
    const save = this.db.prepare("UPDATE chunks SET model = ?, vector = ? WHERE id = ?");
    try {
      for (let i = 0; i < rows.length; i += EMBED_BATCH) {
        const batch = rows.slice(i, i + EMBED_BATCH);
        const vectors = await this.embedder.embed(batch.map((r) => `${r.section}\n${r.text}`));
        batch.forEach((r, j) => save.run(this.embedder!.model, toBlob(vectors[j]!), r.id));
      }
    } catch (err) {
      // Keyword search still works; the next sync tries again.
      console.error(`[rag] embedding failed: ${err instanceof Error ? err.name : "error"}`);
    }
  }

  async search(query: string, limit = 6): Promise<DocSearchResult> {
    const unreadable = await this.sync();
    const scores = new Map<number, number>();
    const add = (ids: number[]) => ids.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF + rank)));

    const q = ftsQuery(query);
    if (q) {
      const rows = this.db.prepare("SELECT rowid AS id FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT ?").all(q, CANDIDATES);
      add((rows as { id: number }[]).map((r) => r.id));
    }

    let mode: DocSearchResult["mode"] = "keywords";
    if (this.embedder) {
      try {
        const [vector] = await this.embedder.embed([query]);
        const rows = this.db.prepare("SELECT id, vector FROM chunks WHERE model = ?").all(this.embedder.model) as { id: number; vector: Uint8Array }[];
        if (vector && rows.length) {
          const ranked = rows.map((r) => ({ id: r.id, s: cosine(vector, fromBlob(r.vector)) })).sort((a, b) => b.s - a.s);
          add(ranked.slice(0, CANDIDATES).map((r) => r.id));
          mode = "keywords+meaning";
        }
      } catch (err) {
        console.error(`[rag] query embedding failed: ${err instanceof Error ? err.name : "error"}`);
      }
    }

    const get = this.db.prepare("SELECT document, section, text FROM chunks WHERE id = ?");
    const hits = [...scores]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => get.get(id) as unknown as DocHit | undefined)
      .filter((h): h is DocHit => !!h)
      .map((h) => ({ document: h.document, section: h.section, text: h.text }));
    return { mode, hits, unreadable };
  }

  stats(): { document: string; chunks: number }[] {
    return this.db.prepare("SELECT document, count(*) AS chunks FROM chunks GROUP BY document ORDER BY document").all() as never;
  }
}
