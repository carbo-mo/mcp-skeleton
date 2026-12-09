import type { Block, DocKind } from "../types.js";
import { htmlToMarkdown, tidy } from "../text.js";
import { readPdf } from "./pdf.js";

const MAX_SHEET_ROWS = 5000;
const MAX_SHEET_COLS = 60;

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/** File types the index can read. Others are listed as unreadable. */
export const READABLE = [".pdf", ".docx", ".md", ".markdown", ".txt", ".html", ".htm", ".json", ".xlsx", ".csv", ".eml", ".msg"];

/** Markdown → headings and blocks. Code fences and tables stay whole (atomic) when they fit in a chunk. */
export function markdownBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  let buf: string[] = [];
  let fence = false;
  let table = false;
  const flush = (atomic = false) => {
    const text = tidy(buf.join("\n"));
    if (text) blocks.push({ type: "text", text, ...(atomic ? { atomic } : {}) });
    buf = [];
  };
  for (const line of md.replace(/\r/g, "").split("\n")) {
    if (line.trimStart().startsWith("```")) {
      if (!fence) flush();
      buf.push(line);
      fence = !fence;
      if (!fence) flush(true);
      continue;
    }
    if (fence) {
      buf.push(line);
      continue;
    }
    const isRow = /^\s*\|/.test(line);
    if (isRow !== table) {
      flush(table);
      table = isRow;
    }
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      blocks.push({ type: "heading", level: h[1]!.length, text: h[2]!.replace(/[*_`]/g, "").trim() });
    } else if (!line.trim() && !table) flush();
    else buf.push(line);
  }
  flush(table || fence);
  return blocks;
}

// ---------- OpenAPI ----------
interface Schema { $ref?: string; properties?: Record<string, Schema>; items?: Schema; description?: string }
interface Operation {
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: { name: string; in: string; description?: string; required?: boolean; schema?: { default?: unknown } }[];
  requestBody?: { content?: Record<string, { schema?: Schema }> };
  responses?: Record<string, { content?: Record<string, { schema?: Schema }> }>;
}
interface OpenApi { openapi: string; paths: Record<string, Record<string, Operation>>; components?: { schemas?: Record<string, Schema> } }

export function isOpenApi(v: unknown): v is OpenApi {
  return typeof v === "object" && v !== null && "openapi" in v && "paths" in v;
}

/** One block per operation: what it takes, what it sends and which fields it returns. */
export function openApiBlocks(spec: OpenApi): Block[] {
  const schemas = spec.components?.schemas ?? {};
  const refName = (s?: Schema) => (s?.$ref ?? s?.items?.$ref)?.split("/").pop();
  const fieldLines = (root?: Schema, max = 6): string[] => {
    const lines: string[] = [];
    const seen = new Set<string>();
    const todo = [refName(root)];
    while (todo.length && seen.size < max) {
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
  const blocks: Block[] = [];
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
      const params = (op.parameters ?? []).map(
        (p) =>
          `${p.name} (${p.in}${p.required ? ", required" : ""}${p.schema?.default !== undefined ? `, default ${String(p.schema.default)}` : ""})${p.description ? `: ${p.description}` : ""}`,
      );
      const body = op.requestBody?.content?.["application/json"]?.schema;
      const title = `${method.toUpperCase()} ${path}`;
      blocks.push({ type: "heading", level: 1, text: title });
      blocks.push({
        type: "text",
        atomic: true,
        text: [
          title,
          op.tags?.length ? `Tags: ${op.tags.join(", ")}` : "",
          method === "get" ? "" : "This operation writes data.",
          op.summary ?? "",
          op.description ?? "",
          params.length ? `Parameters: ${params.join("; ")}` : "",
          body ? "Request body:" : "",
          ...(body ? fieldLines(body, 4) : []),
          "Returns:",
          ...fieldLines(op.responses?.["200"]?.content?.["application/json"]?.schema),
        ]
          .filter(Boolean)
          .join("\n"),
      });
    }
  }
  return blocks;
}

// ---------- tables, Office files and email ----------
const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();

export function markdownTable(rows: string[][]): string {
  const width = Math.min(MAX_SHEET_COLS, Math.max(1, ...rows.map((r) => r.length)));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => cell(r[i] ?? "")).join(" | ")} |`;
  const [head = [], ...body] = rows;
  return [line(head), `|${" --- |".repeat(width)}`, ...body.slice(0, MAX_SHEET_ROWS).map(line)].join("\n");
}

/** Split CSV respecting quotes. Good enough for exports from Excel and most business systems. */
export function parseCsv(text: string): string[][] {
  const first = text.split("\n", 1)[0] ?? "";
  const delim = first.split(";").length > first.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((v) => v.trim()));
}

async function readDocx(bytes: Uint8Array): Promise<Block[]> {
  const mammoth = (await import("mammoth")).default;
  const { value } = await mammoth.convertToHtml(
    { buffer: Buffer.from(bytes) },
    { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) },
  );
  return markdownBlocks(htmlToMarkdown(value));
}

async function readXlsx(bytes: Uint8Array): Promise<Block[]> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  const blocks: Block[] = [];
  wb.eachSheet((ws) => {
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (c, col) => {
        if (col <= MAX_SHEET_COLS) vals[col - 1] = c.text ?? "";
      });
      rows.push(Array.from(vals, (v) => v ?? ""));
    });
    if (rows.length) blocks.push({ type: "heading", level: 1, text: `Sheet ${ws.name}` }, { type: "text", text: markdownTable(rows) });
  });
  return blocks;
}

type Addr = { name?: string; address?: string; group?: Addr[] };
const addr = (a?: Addr | Addr[] | null): string =>
  (Array.isArray(a) ? a : a ? [a] : [])
    .flatMap((x) => (x.group ? x.group : [x]))
    .map((x) => (x.name && x.address ? `${x.name} <${x.address}>` : x.address || x.name || ""))
    .filter(Boolean)
    .join(", ");

function emailBlocks(h: { from: string; to: string; cc?: string; date?: string; subject?: string; body: string; files: string[] }): Block[] {
  const head = [
    `From: ${h.from}`,
    `To: ${h.to}`,
    h.cc ? `Cc: ${h.cc}` : "",
    h.date ? `Date: ${h.date}` : "",
    `Subject: ${h.subject ?? ""}`,
    h.files.length ? `Attached files (not read): ${h.files.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return [{ type: "heading", level: 1, text: `Email: ${h.subject ?? "(no subject)"}` }, { type: "text", text: head, atomic: true }, ...markdownBlocks(h.body).filter((b) => b.type === "text")];
}

async function readEml(bytes: Uint8Array): Promise<Block[]> {
  const PostalMime = (await import("postal-mime")).default;
  const m = await PostalMime.parse(bytes);
  return emailBlocks({
    from: addr(m.from as Addr | undefined),
    to: addr(m.to as Addr[] | undefined),
    cc: addr(m.cc as Addr[] | undefined),
    date: m.date,
    subject: m.subject,
    body: m.text || htmlToMarkdown(m.html ?? ""),
    files: (m.attachments ?? []).map((a) => a.filename ?? "unnamed"),
  });
}

async function readMsg(bytes: Uint8Array): Promise<Block[]> {
  // CommonJS package: the class is the default export's default under NodeNext.
  const mod = (await import("@kenjiuno/msgreader")) as unknown as { default: { default?: unknown } };
  const MsgReader = (mod.default.default ?? mod.default) as typeof import("@kenjiuno/msgreader").default;
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const m = new MsgReader(buf).getFileData();
  const who = (name?: string, email?: string) => (name && email && name !== email ? `${name} <${email}>` : email || name || "");
  const recips = m.recipients ?? [];
  const list = (type: string) =>
    recips
      .filter((r) => (r.recipType ?? "to") === type)
      .map((r) => who(r.name, r.smtpAddress || r.email))
      .filter(Boolean)
      .join(", ");
  return emailBlocks({
    from: who(m.senderName, m.senderSmtpAddress || m.senderEmail),
    to: list("to"),
    cc: list("cc"),
    date: m.messageDeliveryTime || m.clientSubmitTime,
    subject: m.subject,
    body: m.body || htmlToMarkdown(m.bodyHtml ?? ""),
    files: (m.attachments ?? []).map((a) => a.fileName || a.fileNameShort || "unnamed"),
  });
}

/** The kind a file is indexed as, unless its source says otherwise. */
export function defaultKind(name: string, blocks: Block[]): DocKind {
  if (extensionOf(name) === ".json") return "api";
  if ([".md", ".markdown"].includes(extensionOf(name))) return "internal";
  void blocks;
  return "guide";
}

/** Read a file into blocks. Returns undefined for types the index can't read; [] when there is no text (scans). */
export async function readDocument(name: string, bytes: Uint8Array): Promise<Block[] | undefined> {
  const utf8 = () => new TextDecoder().decode(bytes).replace(/^﻿/, "");
  switch (extensionOf(name)) {
    case ".pdf":
      return readPdf(bytes);
    case ".docx":
      return readDocx(bytes);
    case ".md":
    case ".markdown":
      return markdownBlocks(utf8());
    case ".html":
    case ".htm":
      return markdownBlocks(htmlToMarkdown(utf8()));
    case ".txt":
      return markdownBlocks(utf8()).map((b) => (b.type === "heading" ? { type: "text", text: `# ${b.text}` } : b));
    case ".json": {
      let parsed: unknown;
      try {
        parsed = JSON.parse(utf8());
      } catch {
        return undefined;
      }
      return isOpenApi(parsed) ? openApiBlocks(parsed) : undefined;
    }
    case ".xlsx":
      return readXlsx(bytes);
    case ".csv":
      return [{ type: "text", text: markdownTable(parseCsv(utf8())) }];
    case ".eml":
      return readEml(bytes);
    case ".msg":
      return readMsg(bytes);
    default:
      return undefined;
  }
}
