import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { runTurn } from "@/lib/agent";
import { MAX_ATTACHMENTS_PER_MESSAGE, type AttachmentInfo } from "@/lib/attachment-types";
import { BindError } from "@/lib/attachments/store";
import { withAttachments } from "@/lib/attachments/tool";
import { withCharts } from "@/lib/chart-tool";
import { isAuthenticated } from "@/lib/auth";
import { getStore, titleFrom } from "@/lib/db";
import { ConfigError, serverEnv } from "@/lib/env";
import { describeLlmError, foundryLlm } from "@/lib/llm";
import { connectMcp, ToolServiceUnavailable, type ToolHost } from "@/lib/mcp";
import { citedIds, sourcesIn } from "@/lib/citations";
import { Tracer } from "@/lib/trace/tracer";
import { confirmationNotes } from "@/lib/confirm-notes";
import { withSources } from "@/lib/source-tool";
import { withPlan } from "@/lib/plan-tool";
import { withReplies } from "@/lib/reply-tools";
import { docSearchBackend, withDocSearch, type DocSearchBackend } from "@/lib/rag/tool";
import type { StreamEvent, UiMessage } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    conversationId: z.uuid().optional(),
    message: z.string().trim().max(4000),
    attachmentIds: z.array(z.uuid()).max(MAX_ATTACHMENTS_PER_MESSAGE).default([]),
  })
  .refine((b) => b.message.length > 0 || b.attachmentIds.length > 0);

function safeError(err: unknown): string {
  if (err instanceof ConfigError) return err.message;
  if (err instanceof ToolServiceUnavailable) return "Couldn't reach the MCP server. Is it running?";
  return describeLlmError(err) ?? "Something went wrong while answering. Please try again.";
}

/**
 * Make this conversation's files searchable in it (Qdrant backend only): the ones just sent, and any the index lost
 * (Qdrant's local disk is wiped when App Service restarts; embeddings come back from the cache). Waits a little so
 * this turn can already search them; a failure only means a file is read whole instead.
 */
async function indexFiles(docs: DocSearchBackend, files: { id: string; name: string; hasText: boolean }[], conversationId: string, bytesOf: (id: string) => Uint8Array | undefined) {
  if (!docs.indexAttachment || !docs.hasAttachment) return;
  const work = files
    .filter((a) => a.hasText)
    .map(async (a) => {
      try {
        if (await docs.hasAttachment!(a.id)) return;
        const bytes = bytesOf(a.id);
        if (!bytes) return;
        const n = await docs.indexAttachment!({ conversationId, attachmentId: a.id, name: a.name, bytes });
        console.error(`[rag] attachment indexed: ${a.id} (${n} passages)`);
      } catch (err) {
        console.error(`[rag] attachment not indexed: ${a.id} ${err instanceof Error ? err.name : "error"}`);
      }
    });
  await Promise.race([Promise.all(work), new Promise((r) => setTimeout(r, 20_000))]);
}

export async function POST(req: NextRequest) {
  if (!(await isAuthenticated(req))) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: `Message must be up to 4000 characters, with at most ${MAX_ATTACHMENTS_PER_MESSAGE} files.` }, { status: 400 });
  }
  const { conversationId, message, attachmentIds } = parsed.data;

  const store = getStore(process.env.CHAT_DB_PATH || "./data/chat.db");
  // Check the files before creating a conversation, so a stale upload doesn't leave an empty chat behind.
  const pending = attachmentIds.map((id) => store.attachments.get(id));
  if (pending.some((a) => !a || (a.conversationId !== null && a.conversationId !== conversationId))) {
    return NextResponse.json({ error: "An attached file was not found. Attach it again." }, { status: 400 });
  }
  const conv = conversationId ? store.get(conversationId) : store.create(titleFrom(message || pending[0]!.name));
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });

  let attached: AttachmentInfo[];
  try {
    attached = store.attachments
      .bind(attachmentIds, conv.id)
      .map(({ id, name, size, kind, sections, hasText }) => ({ id, name, size, kind, sections, hasText }));
  } catch (err) {
    if (err instanceof BindError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }

  const now = new Date();
  const userMsg: UiMessage = {
    id: crypto.randomUUID(),
    role: "user",
    text: message,
    tools: [],
    ...(attached.length ? { attachments: attached } : {}),
    createdAt: now.toISOString(),
  };
  const assistant: UiMessage = { id: crypto.randomUUID(), role: "assistant", text: "", tools: [], createdAt: now.toISOString() };
  const signal = req.signal;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const emit = (event: StreamEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // client went away
        }
      };
      emit({ type: "conversation", id: conv.id, title: conv.title });
      // How this answer is made, step by step (lib/trace). Saved with the message.
      const tracer = new Tracer(assistant.id, (span) => emit({ type: "span", span }));
      tracer.question(message.split(/\s+/).filter(Boolean).length, attached.length);

      let host: ToolHost | undefined;
      let told: ReturnType<typeof store.takeNewConfirmations> = [];
      try {
        const env = serverEnv();
        const earlier = conv.uiMessages.flatMap((m) => m.tools);
        const nextId = Math.max(0, ...sourcesIn(earlier).map((s) => Number(s.id.slice(1)))) + 1;
        const files = store.attachments;
        const reader = {
          find: (id: string) => {
            const a = files.get(id);
            return a && a.conversationId === conv.id ? { name: a.name, kind: a.kind, sections: files.sections(id) } : undefined;
          },
        };
        const docs = docSearchBackend(env);
        await indexFiles(docs, files.forConversation(conv.id), conv.id, (id) => files.bytes(id));
        const mcp = await connectMcp(env.MCP_URL);
        host = withReplies(withSources(withPlan(withCharts(withAttachments(withDocSearch(mcp, docs, conv.id, nextId), reader), earlier)), earlier));
        const load = (id: string) => {
          const a = files.get(id);
          const bytes = a && a.conversationId === conv.id ? files.bytes(id) : undefined;
          return a && bytes ? { mime: a.mime, bytes } : undefined;
        };
        // What happened to cards the person confirmed since the last message.
        told = store.takeNewConfirmations(conv.id);
        const history = await runTurn({
          history: [...conv.llmMessages, ...confirmationNotes(told)],
          userText: message,
          attachments: attached,
          assistant,
          llm: foundryLlm(env, load),
          tools: host,
          emit,
          signal,
          now,
          tracer,
        });
        const found = sourcesIn(assistant.tools).map((src) => src.id);
        tracer.used(found, citedIds(assistant.text, sourcesIn(assistant.tools)));
        tracer.finish("ok");
        assistant.trace = tracer.spans();
        store.save(conv.id, [...conv.uiMessages, userMsg, assistant], history);
        emit({ type: "done" });
      } catch (err) {
        const stopped = signal.aborted;
        if (!stopped) console.error("[chat] turn failed:", err);
        // Keep the visible exchange; leave the model history unchanged so a retry starts clean.
        assistant.error = stopped ? "Stopped." : safeError(err);
        for (const t of assistant.tools) if (t.status === "running") t.status = "error";
        tracer.finish(stopped ? "cancelled" : "error", assistant.error);
        assistant.trace = tracer.spans();
        store.save(conv.id, [...conv.uiMessages, userMsg, assistant], conv.llmMessages);
        store.unsee(told.map((c) => c.changeId));
        emit({ type: "error", message: assistant.error });
      } finally {
        await host?.close().catch(() => {});
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
