import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DatabaseSync as Database } from "node:sqlite";
import type { AttachmentInfo, AttachmentKind } from "../attachment-types";
import type { Extracted, Section } from "./extract";
import { mimeFor } from "./extract";

/** Where attachment bytes live (git-ignored). On App Service: /home/data/attachments. */
export function attachmentsDir(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.ATTACHMENTS_DIR || "./data/attachments");
}

/** Uploads never sent in a message are removed after this long. */
const UNBOUND_TTL_MS = 24 * 60 * 60 * 1000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Row {
  id: string;
  conversation_id: string | null;
  name: string;
  kind: AttachmentKind;
  mime: string;
  size: number;
  sha256: string;
  sections: string;
  created_at: string;
}

export interface StoredAttachment extends AttachmentInfo {
  conversationId: string | null;
  mime: string;
  createdAt: string;
}

export class BindError extends Error {}

const toInfo = (r: Row): StoredAttachment => {
  const sections = JSON.parse(r.sections) as Section[];
  return {
    id: r.id,
    name: r.name,
    size: r.size,
    kind: r.kind,
    sections: sections.length,
    hasText: sections.length > 0,
    conversationId: r.conversation_id,
    mime: r.mime,
    createdAt: r.created_at,
  };
};

/**
 * Files people attach in the chat. Metadata and extracted text sit in chat.db; the bytes sit in a folder,
 * named by id only, so a client-supplied name never reaches the file system.
 */
export class AttachmentStore {
  constructor(
    private readonly db: Database,
    private readonly dir: string,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        conversation_id TEXT,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        sections TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS attachments_conversation ON attachments (conversation_id);
    `);
  }

  private pathFor(id: string): string {
    if (!ID.test(id)) throw new Error("bad attachment id");
    return join(this.dir, id);
  }

  add(name: string, bytes: Uint8Array, extracted: Extracted, now = new Date()): StoredAttachment {
    this.pruneUnbound(now);
    const id = crypto.randomUUID();
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.pathFor(id), bytes, { flag: "wx", mode: 0o600 });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    this.db
      .prepare("INSERT INTO attachments (id, name, kind, mime, size, sha256, sections, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, name, extracted.kind, mimeFor(extracted.kind, name), bytes.byteLength, sha256, JSON.stringify(extracted.sections), now.toISOString());
    return this.get(id)!;
  }

  get(id: string): StoredAttachment | undefined {
    if (!ID.test(id)) return undefined;
    const r = this.db.prepare("SELECT * FROM attachments WHERE id = ?").get(id) as unknown as Row | undefined;
    return r ? toInfo(r) : undefined;
  }

  sections(id: string): Section[] {
    const r = this.db.prepare("SELECT sections FROM attachments WHERE id = ?").get(id) as unknown as { sections: string } | undefined;
    return r ? (JSON.parse(r.sections) as Section[]) : [];
  }

  bytes(id: string): Buffer | undefined {
    if (!this.get(id)) return undefined;
    try {
      return readFileSync(this.pathFor(id));
    } catch {
      return undefined;
    }
  }

  forConversation(conversationId: string): StoredAttachment[] {
    const rows = this.db
      .prepare("SELECT * FROM attachments WHERE conversation_id = ? ORDER BY created_at")
      .all(conversationId) as unknown as Row[];
    return rows.map(toInfo);
  }

  /** Attach uploads to a conversation. Each must be unsent, or already belong to this conversation. */
  bind(ids: string[], conversationId: string): StoredAttachment[] {
    const found = [...new Set(ids)].map((id) => this.get(id));
    if (found.some((a) => !a || (a.conversationId !== null && a.conversationId !== conversationId))) {
      throw new BindError("An attachment was not found. Attach the file again.");
    }
    const update = this.db.prepare("UPDATE attachments SET conversation_id = ? WHERE id = ? AND (conversation_id IS NULL OR conversation_id = ?)");
    for (const a of found) update.run(conversationId, a!.id, conversationId);
    return found.map((a) => ({ ...a!, conversationId }));
  }

  /** Only uploads that were never sent can be removed one by one. */
  removeUnbound(id: string): boolean {
    const a = this.get(id);
    if (!a || a.conversationId !== null) return false;
    this.drop([id]);
    return true;
  }

  removeConversation(conversationId: string): void {
    this.drop(this.forConversation(conversationId).map((a) => a.id));
  }

  pruneUnbound(now = new Date()): void {
    const cutoff = new Date(now.getTime() - UNBOUND_TTL_MS).toISOString();
    const rows = this.db
      .prepare("SELECT id FROM attachments WHERE conversation_id IS NULL AND created_at < ?")
      .all(cutoff) as unknown as { id: string }[];
    this.drop(rows.map((r) => r.id));
  }

  private drop(ids: string[]): void {
    const del = this.db.prepare("DELETE FROM attachments WHERE id = ?");
    for (const id of ids) {
      rmSync(this.pathFor(id), { force: true });
      del.run(id);
    }
  }
}
