import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Embedder } from "./types.js";

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** What the index holds for one file in one collection. */
export interface FileRecord {
  collection: string;
  path: string;
  hash: string;
  format: string;
  chunks: number;
  readable: boolean;
}

/**
 * The record of what is indexed, plus every embedding ever made (by model and text hash). Lives on durable
 * storage (/home/data on App Service): Qdrant itself can be rebuilt from here without calling Foundry again.
 * Holds confidential text-derived data, so it is readable by this user only.
 */
export class IndexCache {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const fresh = file !== ":memory:" && !existsSync(file);
    this.db = new DatabaseSync(file);
    if (fresh) chmodSync(file, 0o600);
    // Network storage (App Service /home) can't do WAL; the chat app's setting applies here too.
    this.db.exec(`PRAGMA journal_mode = ${process.env.CHAT_DB_JOURNAL === "DELETE" ? "DELETE" : "WAL"}`);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS vectors (model TEXT NOT NULL, hash TEXT NOT NULL, vector BLOB NOT NULL, PRIMARY KEY (model, hash));
      CREATE TABLE IF NOT EXISTS files (
        collection TEXT NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL, format TEXT NOT NULL,
        chunks INTEGER NOT NULL, readable INTEGER NOT NULL, indexed_at TEXT NOT NULL,
        PRIMARY KEY (collection, path)
      );
    `);
  }

  files(collection: string): FileRecord[] {
    const rows = this.db.prepare("SELECT collection, path, hash, format, chunks, readable FROM files WHERE collection = ?").all(collection) as unknown as (Omit<FileRecord, "readable"> & { readable: number })[];
    return rows.map((r) => ({ ...r, readable: !!r.readable }));
  }

  saveFile(f: FileRecord): void {
    this.db
      .prepare(
        "INSERT INTO files (collection, path, hash, format, chunks, readable, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT (collection, path) DO UPDATE SET hash = excluded.hash, format = excluded.format, chunks = excluded.chunks, readable = excluded.readable, indexed_at = excluded.indexed_at",
      )
      .run(f.collection, f.path, f.hash, f.format, f.chunks, f.readable ? 1 : 0, new Date().toISOString());
  }

  dropFile(collection: string, path: string): void {
    this.db.prepare("DELETE FROM files WHERE collection = ? AND path = ?").run(collection, path);
  }

  dropCollection(collection: string): void {
    this.db.prepare("DELETE FROM files WHERE collection = ?").run(collection);
  }

  /** Embed texts, calling the embedder only for texts not seen before with this model. */
  async embed(embedder: Embedder, texts: string[]): Promise<number[][]> {
    const hashes = texts.map((t) => sha256(t));
    const get = this.db.prepare("SELECT vector FROM vectors WHERE model = ? AND hash = ?");
    const out: (number[] | undefined)[] = hashes.map((h) => {
      const row = get.get(embedder.model, h) as { vector: Uint8Array } | undefined;
      return row ? Array.from(new Float32Array(row.vector.buffer.slice(row.vector.byteOffset, row.vector.byteOffset + row.vector.byteLength))) : undefined;
    });
    const missing = out.flatMap((v, i) => (v ? [] : [i]));
    if (missing.length) {
      const vectors = await embedder.embed(missing.map((i) => texts[i]!));
      const put = this.db.prepare("INSERT OR REPLACE INTO vectors (model, hash, vector) VALUES (?, ?, ?)");
      this.db.exec("BEGIN");
      try {
        missing.forEach((i, j) => {
          out[i] = vectors[j]!;
          put.run(embedder.model, hashes[i]!, new Uint8Array(new Float32Array(vectors[j]!).buffer));
        });
        this.db.exec("COMMIT");
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
    }
    if (embedder.dimensions === 0 && out[0]) embedder.dimensions = out[0].length;
    return out as number[][];
  }

  close(): void {
    this.db.close();
  }
}
