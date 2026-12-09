import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ToolError, runTool } from "@mcp-skeleton/core";
import type { ApiPost } from "../clients/example/types.js";
import { postId } from "../schemas/common.js";
import { EDITABLE, EDITABLE_KEYS, changesSchema, diffItem, type Changes } from "../schemas/post.js";
import { TTL_MS, fingerprint, sameSecret, stable, takeWrite } from "./pending-changes.js";
import { APPLY, PREPARE, SERVER_NAME, type ToolDeps } from "./types.js";

/*
 * The write pattern. Copy it for any change to a record:
 *  1. prepare_* (the assistant may call it) reads the record, validates the change and stores it. Saves nothing.
 *  2. The chat shows a Confirm card; a signed-in person presses Confirm.
 *  3. The interface calls apply_* with WRITE_KEY (hidden from the assistant: every apply_* tool is).
 *  4. apply_* checks the key, takes the change once, locks the record, checks it did not change since
 *     it was shown, sends it once (never retried), reads the record back and reports what really happened.
 */
export const PREPARE_UPDATE = "prepare_post_update";
export const APPLY_UPDATE = "apply_post_update";
const KIND = "post_update";

interface PostUpdate {
  postId: number;
  changes: Changes;
  /** The whole record as the person saw it. */
  fingerprint: string;
}

const prepareShape = {
  change_id: z.string(),
  post_id: z.number().int(),
  changes: z.array(diffItem),
  expires_in_minutes: z.number().int(),
  note: z.string(),
};

const applyShape = {
  result: z.enum(["saved", "saved_with_problems", "not_saved", "unknown"]),
  post_id: z.number().int(),
  message: z.string(),
  changes: z.array(diffItem).describe("before = old value, after = value read back from the API."),
  other_changed_fields: z.array(z.string()).describe("Field names that changed although nobody asked for it."),
};

const current = (p: ApiPost | undefined, k: keyof Changes) => (p ? (p[k] ?? null) : null);

/** Registered only when writes are switched on (deps.writes). */
export function registerUpdatePost(server: McpServer, deps: ToolDeps): void {
  const writes = deps.writes;
  if (!writes) return;
  const ctx = (tool: string) => ({ server: SERVER_NAME, tool, audit: deps.audit });
  const read = async (id: number): Promise<ApiPost> => {
    const p = await deps.client.getPost(id);
    if (!p) throw new ToolError("not_found", `Post ${id} was not found in ${deps.apiName}.`);
    return p;
  };

  server.registerTool(
    PREPARE_UPDATE,
    {
      title: "Prepare a post update",
      description:
        "Prepare a change to ONE existing post's title or text and show old and new values. It saves NOTHING: a person " +
        "must confirm it in the interface. Use only when the person clearly asks for a change and gave the new value. " +
        "To only look, use get_post.",
      inputSchema: { post_id: postId, changes: changesSchema.describe("Only the fields to change.") },
      outputSchema: prepareShape,
      annotations: PREPARE,
    },
    async (args) =>
      runTool(ctx(PREPARE_UPDATE), args, async (a) => {
        const post = await read(a.post_id);
        const wanted = a.changes as Changes;
        const keys = EDITABLE_KEYS.filter((k) => wanted[k] !== undefined && wanted[k] !== current(post, k));
        if (!keys.length) throw new ToolError("invalid_input", "There is nothing to change: the post already has these values.");
        const changes: Changes = Object.fromEntries(keys.map((k) => [k, wanted[k]!]));
        const p = writes.pending.add({ kind: KIND, data: { postId: post.id, changes, fingerprint: fingerprint(post) } satisfies PostUpdate });
        return {
          change_id: p.id,
          post_id: post.id,
          changes: keys.map((k) => ({ field: k, label: EDITABLE[k].label, before: current(post, k), after: changes[k]! })),
          expires_in_minutes: TTL_MS / 60_000,
          note: "Nothing has been saved. A person must confirm this change.",
        };
      }),
  );

  server.registerTool(
    APPLY_UPDATE,
    {
      title: "Apply a confirmed post update",
      description:
        "Save a change made with prepare_post_update. Only the interface may call this, after a person confirmed it: it " +
        "needs a secret key that assistants do not have. Each change can be applied once.",
      inputSchema: { change_id: z.uuid(), write_key: z.string().min(1).max(200) },
      outputSchema: applyShape,
      annotations: APPLY,
    },
    async (args) =>
      runTool(ctx(APPLY_UPDATE), args, async (a) => {
        // Checked before taking the change, so a wrong key cannot cancel someone's change.
        if (!sameSecret(a.write_key, writes.key)) throw new ToolError("forbidden", "This change must be confirmed by a person in the interface.");
        const p = takeWrite<PostUpdate>(writes.pending, a.change_id, KIND);
        if (!p) throw new ToolError("not_found", "This change has expired or was already used. Prepare it again.");
        const lockKey = `post/${p.postId}`;
        if (!writes.pending.lock(lockKey)) throw new ToolError("conflict", "Another change to this post is being saved. Prepare yours again.");
        try {
          const before = await read(p.postId);
          if (fingerprint(before) !== p.fingerprint) {
            throw new ToolError("conflict", "The post changed after you reviewed it. Nothing was saved. Prepare the change again.");
          }
          const keys = EDITABLE_KEYS.filter((k) => p.changes[k] !== undefined);

          // Send the whole record with only the asked fields changed: a PUT replaces everything it is given.
          let sent: "accepted" | "rejected" | "unknown" = "accepted";
          try {
            await deps.client.updatePost({ ...before, ...p.changes });
          } catch (err) {
            // A clear refusal (4xx) saved nothing. Anything else, such as a timeout, may have saved it. Never retry.
            const status = err instanceof ToolError ? err.upstreamStatus : undefined;
            sent = status !== undefined && status >= 400 && status < 500 ? "rejected" : "unknown";
          }

          const after = await deps.client.getPost(p.postId).catch(() => undefined);
          if (!after) {
            return {
              result: "unknown" as const,
              post_id: p.postId,
              message: `${deps.apiName} could not be read again, so we do not know whether the change was saved. Check the post before trying again.`,
              changes: keys.map((k) => ({ field: k, label: EDITABLE[k].label, before: current(before, k), after: null })),
              other_changed_fields: [],
            };
          }
          const changes = keys.map((k) => ({ field: k, label: EDITABLE[k].label, before: current(before, k), after: current(after, k) }));
          const saved = keys.filter((k) => current(after, k) === p.changes[k]).length;
          const b = before as unknown as Record<string, unknown>;
          const n = after as unknown as Record<string, unknown>;
          const others = [...new Set([...Object.keys(b), ...Object.keys(n)])].filter((f) => !keys.includes(f as never) && stable(b[f] ?? null) !== stable(n[f] ?? null)).sort();

          const result =
            saved === keys.length && !others.length ? ("saved" as const)
            : saved > 0 || others.length ? ("saved_with_problems" as const)
            : sent === "unknown" ? ("unknown" as const)
            : ("not_saved" as const);
          const message = {
            saved: "Saved. We read the post again and every value is correct.",
            saved_with_problems: "Something changed, but not exactly as planned. Check the post now.",
            not_saved: sent === "rejected" ? `Not saved. ${deps.apiName} refused the change and still shows the old values.` : `Not saved. ${deps.apiName} accepted the request but still shows the old values.`,
            unknown: `${deps.apiName} did not confirm the change and still shows the old values. It may still be saved later. Check before trying again.`,
          }[result];
          return { result, post_id: p.postId, message, changes, other_changed_fields: others };
        } finally {
          writes.pending.unlock(lockKey);
        }
      }),
  );
}
