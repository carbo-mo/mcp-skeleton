/** Small text helpers shared by the readers, the chunker and the index. */

export const tidy = (s: string) =>
  s.replace(/\r/g, "").replace(/ /g, " ").replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();

/** Rough token count for sizing chunks (English prose and field names average about 4 characters a token). */
export const tokens = (s: string) => Math.ceil(s.length / 4);

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

/** Rough HTML → Markdown: headings, list items, table rows and line breaks survive; everything else becomes text. */
export function htmlToMarkdown(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n: string, t: string) => `\n${"#".repeat(Number(n))} ${t.replace(/<[^>]+>/g, "").trim()}\n`)
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<tr[^>]*>/gi, "\n| ")
    .replace(/<\/(p|tr|li|table|div)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e] ?? e);
}

/** Lines repeated on most pages are running headers and footers. Digits are ignored, so "Page 4 of 39" repeats too. */
export function repeatedLines(pages: string[][]): Set<string> {
  const key = (l: string) => l.replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  const counts = new Map<string, number>();
  for (const p of pages) for (const k of new Set(p.map(key))) counts.set(k, (counts.get(k) ?? 0) + 1);
  const out = new Set<string>();
  if (pages.length < 4) return out;
  for (const [k, n] of counts) if (k && n >= pages.length * 0.6) out.add(k);
  return out;
}
export const repeatKey = (l: string) => l.replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

/**
 * Words worth matching exactly: codes, numbers, identifiers. Indexed without stemming so "A1100", "11 00",
 * "dateTimeCreated" and "CON_IM" match as written. Spaced number pairs ("11 00", "10 41") are also joined ("1100").
 */
export function codes(text: string): string {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b\d{2}\s\d{2}\b/g)) out.add(m[0].replace(/\s/g, ""));
  for (const w of text.match(/[\p{L}\p{N}_./-]+/gu) ?? []) {
    const t = w.replace(/^[./-]+|[./-]+$/g, "");
    if (t.length < 2 || t.length > 48) continue;
    const hasDigit = /\d/.test(t);
    const camel = /[a-z][A-Z]/.test(t);
    const snake = /_/.test(t);
    const caps = /^[A-Z]{2,}[A-Z0-9]*$/.test(t);
    if (hasDigit || camel || snake || caps) out.add(t.toLowerCase());
  }
  return [...out].join(" ");
}

/** BM25 text: the passage plus the separate words of camelCase and snake_case names, so "clearing file" finds clearingFileNumber. */
export function searchable(text: string): string {
  const extra = new Set<string>();
  for (const w of text.match(/[A-Za-z_]{6,}/g) ?? []) {
    const parts = w.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
    if (parts !== w) extra.add(parts);
  }
  return extra.size ? `${text}\n${[...extra].join(" ")}` : text;
}

/** "Billing - Invoices - User Guide - V1.2.pdf" → "Billing - Invoices - User Guide". */
export function documentTitle(name: string): string {
  return name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/\s*-?\s*v\d+(\.\d+)*\s*$/i, "")
    .replace(/\s*\(\d+\)\s*$/, "")
    .trim();
}
