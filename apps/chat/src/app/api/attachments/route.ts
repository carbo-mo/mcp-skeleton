import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { attachmentKind, MAX_ATTACHMENT_BYTES, MAX_VISUAL_BYTES, type AttachmentInfo } from "@/lib/attachment-types";
import { extractAttachment, looksLike } from "@/lib/attachments/extract";
import { getStore } from "@/lib/db";
import { formatBytes } from "@/lib/doc-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Keep the name for display only; files are stored by id. */
function displayName(raw: string): string {
  const base = raw.normalize("NFKC").split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 150) || "file";
}

/** Upload one chat attachment as multipart/form-data field "file". It is linked to a conversation when sent. */
export async function POST(req: NextRequest) {
  if (!(await isAuthenticated(req))) return fail("Not signed in", 401);
  const tooLarge = (limit: number) => fail(`File is larger than ${formatBytes(limit)}.`, 413);
  if (Number(req.headers.get("content-length") ?? "0") > MAX_ATTACHMENT_BYTES + 64 * 1024) return tooLarge(MAX_ATTACHMENT_BYTES);

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return fail("No file received.", 400);
  const name = displayName(file.name);
  const kind = attachmentKind(name);
  if (!kind) return fail("This file type can't be attached. Use PDF, image (JPG/PNG), Word, Excel, CSV, text or email.", 415);
  if (file.size === 0) return fail("File is empty.", 400);
  if (file.size > MAX_ATTACHMENT_BYTES) return tooLarge(MAX_ATTACHMENT_BYTES);
  if (kind === "image" && file.size > MAX_VISUAL_BYTES) return tooLarge(MAX_VISUAL_BYTES);

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!looksLike(kind, name, bytes)) return fail("The file's contents don't match its type.", 415);

  let extracted;
  try {
    extracted = await extractAttachment(name, bytes);
  } catch (err) {
    console.error(`[chat] attachment unreadable (${kind}): ${err instanceof Error ? err.name : "error"}`);
    return fail("Couldn't read this file. It may be damaged or password-protected.", 422);
  }
  // A scan is sent to the model as a file on every turn.
  if (kind === "pdf" && !extracted.sections.length && bytes.byteLength > MAX_VISUAL_BYTES) {
    return fail(`This PDF has no text (it looks scanned). Scanned PDFs must be under ${formatBytes(MAX_VISUAL_BYTES)}.`, 413);
  }

  const a = getStore(process.env.CHAT_DB_PATH || "./data/chat.db").attachments.add(name, bytes, extracted);
  console.error(`[chat] attachment uploaded: ${a.id} ${a.kind} (${a.size} bytes, ${a.sections} parts)`);
  const info: AttachmentInfo = { id: a.id, name: a.name, size: a.size, kind: a.kind, sections: a.sections, hasText: a.hasText };
  return NextResponse.json({ attachment: info }, { status: 201 });
}
