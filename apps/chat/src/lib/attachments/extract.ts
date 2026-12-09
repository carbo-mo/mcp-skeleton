import { attachmentKind, type AttachmentKind } from "../attachment-types";
import { dropRepeated, htmlToMarkdown } from "../rag/extract";

/** One labelled part of a document ("Page 2", "Sheet Invoice", "Email"), so answers can say where a value came from. */
export interface Section {
  label: string;
  text: string;
}

export interface Extracted {
  kind: AttachmentKind;
  /** Empty when the file has no readable text (images, scanned PDFs). */
  sections: Section[];
}

const MAX_SHEET_ROWS = 2000;
const MAX_SHEET_COLS = 60;
/** Stored text per attachment; read_attachment pages through it. */
const MAX_TEXT_CHARS = 2_000_000;

const tidy = (s: string) => s.replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** Check the first bytes match the extension, so a renamed executable or HTML page is refused. */
export function looksLike(kind: AttachmentKind, name: string, bytes: Uint8Array): boolean {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  switch (kind) {
    case "pdf":
      return starts(0x25, 0x50, 0x44, 0x46); // %PDF
    case "image":
      return /\.png$/i.test(name) ? starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) : starts(0xff, 0xd8, 0xff);
    case "docx":
    case "xlsx":
      return starts(0x50, 0x4b, 0x03, 0x04); // ZIP
    case "email":
      if (/\.msg$/i.test(name)) return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1); // OLE
      return isText(bytes);
    case "csv":
    case "text":
      return isText(bytes);
  }
}

function isText(bytes: Uint8Array): boolean {
  return !bytes.subarray(0, 8192).includes(0);
}

export function mimeFor(kind: AttachmentKind, name: string): string {
  switch (kind) {
    case "pdf":
      return "application/pdf";
    case "image":
      return /\.png$/i.test(name) ? "image/png" : "image/jpeg";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "csv":
      return "text/csv";
    case "text":
      return "text/plain";
    case "email":
      return /\.msg$/i.test(name) ? "application/vnd.ms-outlook" : "message/rfc822";
  }
}

const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();

function markdownTable(rows: string[][]): string {
  const width = Math.min(MAX_SHEET_COLS, Math.max(1, ...rows.map((r) => r.length)));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => cell(r[i] ?? "")).join(" | ")} |`;
  const [head = [], ...body] = rows;
  return [line(head), `|${" --- |".repeat(width)}`, ...body.map(line)].join("\n");
}

/** Split CSV respecting quotes. Good enough for exports from Excel and most systems. */
export function parseCsv(text: string): string[][] {
  const delim = (text.split("\n", 1)[0]?.split(";").length ?? 0) > (text.split("\n", 1)[0]?.split(",").length ?? 0) ? ";" : ",";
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

function tableSection(label: string, rows: string[][]): Section {
  const cut = rows.length > MAX_SHEET_ROWS + 1;
  const kept = cut ? rows.slice(0, MAX_SHEET_ROWS + 1) : rows;
  const note = cut ? `\n\n(Only the first ${MAX_SHEET_ROWS} of ${rows.length - 1} rows are shown.)` : "";
  return { label, text: `${markdownTable(kept)}${note}` };
}

async function readPdf(bytes: Uint8Array): Promise<Section[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false });
  return dropRepeated(text)
    .map((t, i) => ({ label: `Page ${i + 1}`, text: tidy(t) }))
    .filter((s) => s.text.length > 0);
}

async function readDocx(bytes: Uint8Array): Promise<Section[]> {
  const mammoth = (await import("mammoth")).default;
  const { value } = await mammoth.convertToHtml(
    { buffer: Buffer.from(bytes) },
    { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) },
  );
  const text = tidy(htmlToMarkdown(value));
  return text ? [{ label: "Document", text }] : [];
}

async function readXlsx(bytes: Uint8Array): Promise<Section[]> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  const out: Section[] = [];
  wb.eachSheet((ws) => {
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (c, col) => {
        if (col <= MAX_SHEET_COLS) vals[col - 1] = c.text ?? "";
      });
      rows.push(Array.from(vals, (v) => v ?? ""));
    });
    if (rows.length) out.push(tableSection(`Sheet ${ws.name}`, rows));
  });
  return out;
}

type Addr = { name?: string; address?: string; group?: Addr[] };
const addr = (a?: Addr | Addr[] | null): string =>
  (Array.isArray(a) ? a : a ? [a] : [])
    .flatMap((x) => (x.group ? x.group : [x]))
    .map((x) => (x.name && x.address ? `${x.name} <${x.address}>` : x.address || x.name || ""))
    .filter(Boolean)
    .join(", ");

function emailText(h: { from: string; to: string; cc?: string; date?: string; subject?: string; body: string; files: string[] }): string {
  return tidy(
    [
      `From: ${h.from}`,
      `To: ${h.to}`,
      h.cc ? `Cc: ${h.cc}` : "",
      h.date ? `Date: ${h.date}` : "",
      `Subject: ${h.subject ?? ""}`,
      h.files.length ? `Attached files (not read): ${h.files.join(", ")}` : "",
      "",
      h.body,
    ]
      .filter((l, i) => l || i === 6)
      .join("\n"),
  );
}

async function readEml(bytes: Uint8Array): Promise<Section[]> {
  const PostalMime = (await import("postal-mime")).default;
  const m = await PostalMime.parse(bytes);
  const text = emailText({
    from: addr(m.from as Addr | undefined),
    to: addr(m.to as Addr[] | undefined),
    cc: addr(m.cc as Addr[] | undefined),
    date: m.date,
    subject: m.subject,
    body: m.text || htmlToMarkdown(m.html ?? ""),
    files: (m.attachments ?? []).map((a) => a.filename ?? "unnamed"),
  });
  return [{ label: "Email", text }];
}

async function readMsg(bytes: Uint8Array): Promise<Section[]> {
  const MsgReader = (await import("@kenjiuno/msgreader")).default;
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
  const text = emailText({
    from: who(m.senderName, m.senderSmtpAddress || m.senderEmail),
    to: list("to"),
    cc: list("cc"),
    date: m.messageDeliveryTime || m.clientSubmitTime,
    subject: m.subject,
    body: m.body || htmlToMarkdown(m.bodyHtml ?? ""),
    files: (m.attachments ?? []).map((a) => a.fileName || a.fileNameShort || "unnamed"),
  });
  return [{ label: "Email", text }];
}

async function sectionsFor(kind: AttachmentKind, name: string, bytes: Uint8Array): Promise<Section[]> {
  const utf8 = () => new TextDecoder().decode(bytes).replace(/^﻿/, "");
  switch (kind) {
    case "pdf":
      return readPdf(bytes);
    case "docx":
      return readDocx(bytes);
    case "xlsx":
      return readXlsx(bytes);
    case "csv":
      return [tableSection("Table", parseCsv(utf8()))];
    case "text": {
      const t = tidy(utf8());
      return t ? [{ label: "Text", text: t }] : [];
    }
    case "email":
      return /\.msg$/i.test(name) ? readMsg(bytes) : readEml(bytes);
    case "image":
      return [];
  }
}

/** Read an attachment's text. Throws if the file is damaged; returns no sections for images and scans. */
export async function extractAttachment(name: string, bytes: Uint8Array): Promise<Extracted> {
  const kind = attachmentKind(name);
  if (!kind) throw new Error("unsupported attachment type");
  let budget = MAX_TEXT_CHARS;
  const sections: Section[] = [];
  for (const s of await sectionsFor(kind, name, bytes)) {
    if (budget <= 0) break;
    sections.push(s.text.length > budget ? { label: s.label, text: `${s.text.slice(0, budget)}\n\n(Text cut here: the file is too long.)` } : s);
    budget -= s.text.length;
  }
  return { kind, sections };
}
