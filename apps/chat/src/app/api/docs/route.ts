import { NextResponse, type NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { formatBytes, isAllowedDoc, MAX_DOC_BYTES } from "@/lib/doc-types";
import { DocStore, docsDir } from "@/lib/docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const unauthorized = () => NextResponse.json({ error: "Not signed in" }, { status: 401 });

export async function GET(req: NextRequest) {
  if (!(await isAuthenticated(req))) return unauthorized();
  return NextResponse.json({ docs: new DocStore(docsDir()).list() });
}

/** Upload one file as multipart/form-data field "file". */
export async function POST(req: NextRequest) {
  if (!(await isAuthenticated(req))) return unauthorized();

  const tooLarge = () =>
    NextResponse.json({ error: `File is larger than ${formatBytes(MAX_DOC_BYTES)}.` }, { status: 413 });
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_DOC_BYTES + 64 * 1024) return tooLarge();

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file received." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "File is empty." }, { status: 400 });
  if (file.size > MAX_DOC_BYTES) return tooLarge();
  if (!isAllowedDoc(file.name)) {
    return NextResponse.json({ error: "Unsupported file type." }, { status: 415 });
  }

  try {
    const doc = await new DocStore(docsDir()).save(file.name, new Uint8Array(await file.arrayBuffer()));
    console.error(`[chat] doc uploaded: ${doc.name} (${doc.size} bytes)`);
    return NextResponse.json({ doc }, { status: 201 });
  } catch (err) {
    console.error("[chat] doc upload failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Couldn't save the file." }, { status: 400 });
  }
}
