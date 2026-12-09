import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DatabaseSync as Database } from "node:sqlite";
import type { LlmMessage } from "./agent";
import { AttachmentStore, attachmentsDir } from "./attachments/store";
import type { ConversationSummary, UiMessage } from "./types";

// Loaded at runtime so the bundler doesn't try to resolve the (newer) built-in module.
function sqlite(): typeof import("node:sqlite") {
  return process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
}

export interface Conversation extends ConversationSummary {
  uiMessages: UiMessage[];
  llmMessages: LlmMessage[];
}

/** What happened when a person pressed Confirm on a prepared card. */
export interface ConfirmationRecord {
  changeId: string;
  conversationId: string;
  /** The apply tool that ran, e.g. apply_post_update. */
  kind: string;
  /** The apply tool's structured answer (saved / refused / the API's reply), when there was one. */
  outcome?: unknown;
  /** Safe message when the apply call itself failed. */
  error?: string;
  at: string;
}

interface Row {
  id: string;
  title: string;
  updated_at: string;
  ui_messages: string;
  llm_messages: string;
}

/** Conversation history store. One shared history: everyone signs in with the same password. */
export class ChatStore {
  private db: Database;
  readonly attachments: AttachmentStore;

  constructor(path: string, attachmentDir = attachmentsDir()) {
    if (path !== ":memory:") mkdirSync(dirname(resolve(/*turbopackIgnore: true*/ path)), { recursive: true });
    this.db = new (sqlite().DatabaseSync)(path === ":memory:" ? path : resolve(/*turbopackIgnore: true*/ path));
    // WAL needs shared memory that network shares (App Service /home, Azure Files) do not support reliably.
    const journal = process.env.CHAT_DB_JOURNAL?.toUpperCase() === "DELETE" ? "DELETE" : "WAL";
    this.db.exec(`
      PRAGMA journal_mode = ${journal};
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        ui_messages TEXT NOT NULL DEFAULT '[]',
        llm_messages TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS conversations_updated ON conversations (updated_at DESC);
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS confirmations (
        change_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        outcome TEXT,
        error TEXT,
        at TEXT NOT NULL,
        seen INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS confirmations_conversation ON confirmations (conversation_id, seen);
    `);
    this.attachments = new AttachmentStore(this.db, attachmentDir);
  }

  /** The conversation whose assistant prepared this change. The id is checked to be a UUID before it gets here. */
  conversationWithChange(changeId: string): string | undefined {
    if (!/^[0-9a-f-]{36}$/.test(changeId)) return undefined;
    const r = this.db
      .prepare("SELECT id FROM conversations WHERE instr(ui_messages, ?) > 0 ORDER BY updated_at DESC LIMIT 1")
      .get(`"change_id":"${changeId}"`) as unknown as { id: string } | undefined;
    return r?.id;
  }

  recordConfirmation(c: ConfirmationRecord): void {
    this.db
      .prepare("INSERT OR REPLACE INTO confirmations (change_id, conversation_id, kind, outcome, error, at, seen) VALUES (?, ?, ?, ?, ?, ?, 0)")
      .run(c.changeId, c.conversationId, c.kind, c.outcome === undefined ? null : JSON.stringify(c.outcome), c.error ?? null, c.at);
  }

  private confirmationRows(sql: string, conversationId: string): ConfirmationRecord[] {
    const rows = this.db.prepare(sql).all(conversationId) as unknown as {
      change_id: string; conversation_id: string; /** The apply tool that ran, e.g. apply_post_update. */
  kind: string; outcome: string | null; error: string | null; at: string;
    }[];
    return rows.map((r) => ({
      changeId: r.change_id,
      conversationId: r.conversation_id,
      kind: r.kind,
      ...(r.outcome !== null ? { outcome: JSON.parse(r.outcome) as unknown } : {}),
      ...(r.error !== null ? { error: r.error } : {}),
      at: r.at,
    }));
  }

  confirmationsFor(conversationId: string): ConfirmationRecord[] {
    return this.confirmationRows("SELECT * FROM confirmations WHERE conversation_id = ? ORDER BY at", conversationId);
  }

  /** Confirmations the assistant hasn't been told about yet; marks them as told. */
  takeNewConfirmations(conversationId: string): ConfirmationRecord[] {
    const out = this.confirmationRows("SELECT * FROM confirmations WHERE conversation_id = ? AND seen = 0 ORDER BY at", conversationId);
    this.db.prepare("UPDATE confirmations SET seen = 1 WHERE conversation_id = ? AND seen = 0").run(conversationId);
    return out;
  }

  /** Put an unseen confirmation back, when the turn that was told about it failed. */
  unsee(changeIds: string[]): void {
    const st = this.db.prepare("UPDATE confirmations SET seen = 0 WHERE change_id = ?");
    for (const id of changeIds) st.run(id);
  }

  list(limit = 100): ConversationSummary[] {
    const rows = this.db
      .prepare("SELECT id, title, updated_at FROM conversations ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as unknown as Row[];
    return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }));
  }

  get(id: string): Conversation | undefined {
    const r = this.db.prepare("SELECT * FROM conversations WHERE id = ?").get(id) as unknown as Row | undefined;
    if (!r) return undefined;
    return {
      id: r.id,
      title: r.title,
      updatedAt: r.updated_at,
      uiMessages: JSON.parse(r.ui_messages) as UiMessage[],
      llmMessages: JSON.parse(r.llm_messages) as LlmMessage[],
    };
  }

  create(title: string, now = new Date()): Conversation {
    const id = crypto.randomUUID();
    const ts = now.toISOString();
    this.db
      .prepare("INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run(id, title, ts, ts);
    return { id, title, updatedAt: ts, uiMessages: [], llmMessages: [] };
  }

  save(id: string, uiMessages: UiMessage[], llmMessages: LlmMessage[], now = new Date()): void {
    this.db
      .prepare("UPDATE conversations SET ui_messages = ?, llm_messages = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(uiMessages), JSON.stringify(llmMessages), now.toISOString(), id);
  }

  remove(id: string): boolean {
    this.attachments.removeConversation(id);
    this.db.prepare("DELETE FROM confirmations WHERE conversation_id = ?").run(id);
    return Number(this.db.prepare("DELETE FROM conversations WHERE id = ?").run(id).changes) > 0;
  }
}

let store: ChatStore | undefined;

export function getStore(path: string): ChatStore {
  store ??= new ChatStore(path);
  return store;
}

export function titleFrom(message: string): string {
  const oneLine = message.replace(/\s+/g, " ").trim();
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}…` : oneLine || "New chat";
}
