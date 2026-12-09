import { extensionOf } from "../doc-types";

/** One searchable section of a document. */
export interface Chunk {
  section: string;
  text: string;
}

const MAX_CHUNK = 1800;
const OVERLAP = 200;

/** Split long text at paragraph or line ends, with a small overlap so facts on a boundary stay together. */
export function splitText(section: string, raw: string): Chunk[] {
  const text = raw.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const out: Chunk[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + MAX_CHUNK, text.length);
    if (end < text.length) {
      const cut = Math.max(text.lastIndexOf("\n", end), text.lastIndexOf(". ", end));
      if (cut > start + MAX_CHUNK / 2) end = cut + 1;
    }
    const piece = text.slice(start, end).trim();
    if (piece.length >= 20) out.push({ section, text: piece });
    if (end >= text.length) break;
    start = end - OVERLAP;
  }
  return out;
}

export function chunkMarkdown(md: string): Chunk[] {
  const out: Chunk[] = [];
  const path: string[] = [];
  let body: string[] = [];
  let inFence = false;
  const flush = () => {
    out.push(...splitText(path.filter(Boolean).join(" > ") || "Start", body.join("\n")));
    body = [];
  };
  for (const line of md.split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    const h = inFence ? null : /^(#{1,4})\s+(.*)$/.exec(line);
    if (!h) {
      body.push(line);
      continue;
    }
    flush();
    path.length = h[1]!.length - 1;
    path[h[1]!.length - 1] = h[2]!.trim();
  }
  flush();
  return out;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

/** Rough HTML → Markdown: headings, list items and line breaks survive; everything else becomes text. */
export function htmlToMarkdown(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n: string, t: string) => `\n${"#".repeat(Number(n))} ${t.replace(/<[^>]+>/g, "").trim()}\n`)
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|tr|li|table|div)>|<br\s*\/?>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e] ?? e);
}

export function chunkHtml(html: string): Chunk[] {
  return chunkMarkdown(htmlToMarkdown(html));
}

interface Schema { $ref?: string; properties?: Record<string, Schema>; items?: Schema; description?: string }
interface Operation {
  summary?: string;
  description?: string;
  parameters?: { name: string; in: string; description?: string; schema?: { default?: unknown } }[];
  responses?: Record<string, { content?: Record<string, { schema?: Schema }> }>;
}
interface OpenApi { openapi: string; paths: Record<string, Record<string, Operation>>; components?: { schemas?: Record<string, Schema> } }

export function isOpenApi(v: unknown): v is OpenApi {
  return typeof v === "object" && v !== null && "openapi" in v && "paths" in v;
}

/** One chunk per operation: what it takes and which fields it returns. */
export function chunkOpenApi(spec: OpenApi): Chunk[] {
  const schemas = spec.components?.schemas ?? {};
  const refName = (s?: Schema) => (s?.$ref ?? s?.items?.$ref)?.split("/").pop();
  const fieldLines = (root?: Schema): string[] => {
    const lines: string[] = [];
    const seen = new Set<string>();
    const todo = [refName(root)];
    while (todo.length && seen.size < 6) {
      const name = todo.shift();
      const schema = name ? schemas[name] : undefined;
      if (!name || !schema || seen.has(name)) continue;
      seen.add(name);
      const props = Object.entries(schema.properties ?? {});
      lines.push(`${name}: ${props.map(([k, p]) => (p.description ? `${k} (${p.description})` : k)).join(", ")}`);
      todo.push(...props.map(([, p]) => refName(p)));
    }
    return lines;
  };
  const out: Chunk[] = [];
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
      const params = (op.parameters ?? []).map(
        (p) => `${p.name} (${p.in}${p.schema?.default !== undefined ? `, default ${String(p.schema.default)}` : ""})${p.description ? `: ${p.description}` : ""}`,
      );
      const text = [
        `${method.toUpperCase()} ${path}`,
        method === "get" ? "" : "This operation writes data. The assistant cannot call it.",
        op.summary ?? "",
        op.description ?? "",
        params.length ? `Parameters: ${params.join("; ")}` : "",
        "Returns:",
        ...fieldLines(op.responses?.["200"]?.content?.["application/json"]?.schema),
      ];
      out.push(...splitText(`${method.toUpperCase()} ${path}`, text.filter(Boolean).join("\n")));
    }
  }
  return out;
}

/** Lines repeated on most pages are running headers and footers. */
export function dropRepeated(pages: string[]): string[] {
  const counts = new Map<string, number>();
  const key = (l: string) => l.replace(/\d+/g, "#").trim();
  for (const p of pages) for (const l of new Set(p.split("\n").map(key))) counts.set(l, (counts.get(l) ?? 0) + 1);
  return pages.map((p) => p.split("\n").filter((l) => pages.length < 4 || (counts.get(key(l)) ?? 0) < pages.length * 0.6).join("\n"));
}

/** Returns undefined for file types (or JSON files) that are not documentation we can read. */
export async function extractChunks(name: string, bytes: Uint8Array): Promise<Chunk[] | undefined> {
  const utf8 = () => new TextDecoder().decode(bytes);
  switch (extensionOf(name)) {
    case ".md":
      return chunkMarkdown(utf8());
    case ".txt":
      return splitText("Text", utf8());
    case ".html":
    case ".htm":
      return chunkHtml(utf8());
    case ".json": {
      const parsed: unknown = JSON.parse(utf8());
      return isOpenApi(parsed) ? chunkOpenApi(parsed) : undefined;
    }
    case ".pdf": {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false });
      return dropRepeated(text).flatMap((t, i) => splitText(`Page ${i + 1}`, t));
    }
    case ".docx": {
      const mammoth = (await import("mammoth")).default;
      const { value } = await mammoth.convertToHtml(
        { buffer: Buffer.from(bytes) },
        { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) },
      );
      return chunkHtml(value);
    }
    case ".xlsx":
    case ".csv":
    case ".eml":
    case ".msg": {
      // Spreadsheets and emails are read the same way as chat attachments.
      const { extractAttachment } = await import("../attachments/extract");
      return (await extractAttachment(name, bytes)).sections.flatMap((s) => splitText(s.label, s.text));
    }
    default:
      return undefined;
  }
}
