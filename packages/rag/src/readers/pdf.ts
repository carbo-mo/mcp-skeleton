import type { Block } from "../types.js";
import { repeatKey, repeatedLines, tidy } from "../text.js";

interface Line {
  page: number;
  column: number;
  y: number;
  size: number;
  font: string;
  text: string;
}

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  fontName: string;
}

const BULLET = /^([•▪◦●○■□➢✓-]|o(?=\s))\s*/;
const NUMBERED = /^((\d+\.)+\d*|\d+\.?|[A-Z]\.)\s+\S/;
const TOC_LINE = /(\.\s?){4,}\s*\d+\s*$/;
const PAGE_FOOTER = /^page\s+\d+(\s+of\s+\d+)?$/i;

interface Run {
  x: number;
  w: number;
  y: number;
  s: string;
  size: number;
  font: string;
}

/**
 * Find an empty vertical gutter that splits the page into two columns (side-by-side tables, two-column
 * layouts). Returns the x of the gutter, or undefined for single-column pages.
 */
export function findGutter(runs: { x: number; w: number }[], width: number): number | undefined {
  if (runs.length < 20 || width <= 0) return undefined;
  let best: { x: number; crossing: number } | undefined;
  for (let x = width * 0.25; x <= width * 0.75; x += Math.max(2, width / 400)) {
    let crossing = 0;
    let left = 0;
    let right = 0;
    for (const r of runs) {
      if (r.x + r.w <= x) left++;
      else if (r.x >= x) right++;
      else crossing++;
    }
    if (left < runs.length * 0.15 || right < runs.length * 0.15) continue;
    if (!best || crossing < best.crossing || (crossing === best.crossing && Math.abs(x - width / 2) < Math.abs(best.x - width / 2))) best = { x, crossing };
  }
  return best && best.crossing <= Math.max(1, runs.length * 0.01) ? best.x : undefined;
}

/** Group runs into lines, left to right. A wide gap inside a line (a table column) becomes " | ". */
function rowsToLines(runs: Run[], page: number, column: number): Line[] {
  const rows: { y: number; size: number; parts: Run[] }[] = [];
  for (const r of runs) {
    let row = rows.find((q) => Math.abs(q.y - r.y) <= Math.max(2, Math.min(q.size, r.size) * 0.35));
    if (!row) rows.push((row = { y: r.y, size: r.size, parts: [] }));
    row.parts.push(r);
  }
  rows.sort((p, q) => q.y - p.y);
  return rows
    .map((r) => {
      r.parts.sort((p, q) => p.x - q.x);
      let text = "";
      let end = -Infinity;
      for (const p of r.parts) {
        const gap = p.x - end;
        if (text && gap > p.size * 4) text += " | ";
        // A visible gap between two runs is a space, unless one is already there.
        else if (text && gap > p.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(p.s)) text += " ";
        text += p.s;
        end = p.x + p.w;
      }
      // The run with the most characters sets the line's size and font.
      const main = [...r.parts].sort((p, q) => q.s.trim().length - p.s.trim().length)[0]!;
      return { page, column, y: r.y, size: main.size, font: main.font, text: text.replace(/\s+/g, " ").replace(/^\|\s*|\s*\|$/g, "").trim() };
    })
    .filter((l) => l.text && /[\p{L}\p{N}]/u.test(l.text));
}

/** A page's text as lines in reading order: the left column top to bottom, then the right. */
function linesOf(items: TextItem[], page: number, width: number): Line[] {
  const runs: Run[] = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = it.transform;
    const size = Math.round(Math.max(Math.hypot(a, b), Math.hypot(c, d)) * 10) / 10;
    runs.push({ x, w: it.width, y, s: it.str, size, font: it.fontName });
  }
  const gutter = findGutter(runs, width);
  if (gutter === undefined) return rowsToLines(runs, page, 0);
  return [...rowsToLines(runs.filter((r) => r.x < gutter), page, 0), ...rowsToLines(runs.filter((r) => r.x >= gutter), page, 1)];
}

/** The size and font most of the text is set in. */
function bodyStyle(lines: Line[]): { size: number; font: string } {
  const bySize = new Map<number, number>();
  const byFont = new Map<string, number>();
  for (const l of lines) bySize.set(l.size, (bySize.get(l.size) ?? 0) + l.text.length);
  const size = [...bySize].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
  for (const l of lines) if (l.size === size) byFont.set(l.font, (byFont.get(l.font) ?? 0) + l.text.length);
  return { size, font: [...byFont].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "" };
}

/**
 * Read a PDF into headings and paragraphs, each with its page. Running headers and footers are dropped.
 * Headings: lines set larger than the body text (levels by size), or numbered lines ("2.1 Job File…") in a
 * different font from the body. Scanned PDFs return no blocks.
 */
export async function readPdf(bytes: Uint8Array): Promise<Block[]> {
  const { getDocumentProxy } = await import("unpdf");
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const pages: Line[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    pages.push(linesOf(content.items as TextItem[], p, page.getViewport({ scale: 1 }).width));
  }
  const repeated = repeatedLines(pages.map((ls) => ls.map((l) => l.text)));
  const lines = pages
    .flat()
    .filter((l) => !repeated.has(repeatKey(l.text)) && !PAGE_FOOTER.test(l.text) && !TOC_LINE.test(l.text));
  if (!lines.length) return [];

  const body = bodyStyle(lines);
  const headingSizes = [...new Set(lines.filter((l) => l.size >= body.size + 1 && l.text.length <= 120).map((l) => l.size))].sort((a, b) => b - a);
  const levelOf = (l: Line): number | undefined => {
    if (l.text.length > 120 || !/\p{L}/u.test(l.text) || BULLET.test(l.text)) return undefined;
    const rank = headingSizes.indexOf(l.size);
    if (rank >= 0) return Math.min(rank + 1, 3);
    const numbered = NUMBERED.exec(l.text);
    if (numbered && l.font !== body.font && l.size >= body.size - 0.5 && l.text.length <= 90 && !/[.:;,]$/.test(l.text)) {
      const depth = (numbered[1]!.match(/\d+/g) ?? []).length;
      return Math.min(Math.max(depth, 1), 3);
    }
    return undefined;
  };

  // The usual gap between two lines of one paragraph; a clearly bigger gap starts a new paragraph.
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1]!;
    const b = lines[i]!;
    const g = a.y - b.y;
    if (a.page === b.page && a.column === b.column && a.size === body.size && b.size === body.size && g > 0 && g < body.size * 3) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const lineGap = gaps[Math.floor(gaps.length / 2)] ?? body.size * 1.4;

  const blocks: Block[] = [];
  let para: string[] = [];
  let paraPage = 0;
  let prev: Line | undefined;
  const flush = () => {
    const text = tidy(para.join("\n"));
    if (text) blocks.push({ type: "text", text, page: paraPage });
    para = [];
  };
  for (const l of lines) {
    const level = levelOf(l);
    if (level !== undefined) {
      flush();
      const last = blocks[blocks.length - 1];
      // A heading that wraps onto a second line continues the same heading.
      if (last?.type === "heading" && last.level === level && last.page === l.page && prev && levelOf(prev) === level && prev.page === l.page) {
        last.text = `${last.text} ${l.text}`;
      } else {
        blocks.push({ type: "heading", level, text: l.text, page: l.page });
      }
      prev = l;
      continue;
    }
    const bullet = BULLET.exec(l.text);
    const sameFlow = prev && prev.page === l.page && prev.column === l.column;
    const gap = sameFlow ? prev!.y - l.y : Infinity;
    const newPara = !sameFlow || gap > lineGap * 1.3 || gap < 0 || levelOf(prev!) !== undefined;
    if (newPara) {
      flush();
      paraPage = l.page;
    }
    // Table rows (cells separated by " | ") stay one per line.
    const tabular = l.text.includes(" | ") || (para.length > 0 && para[para.length - 1]!.includes(" | ")) || /^\d{1,3}\s+\S/.test(l.text) && prev?.text.includes(" | ");
    if (bullet) para.push(`- ${l.text.slice(bullet[0].length)}`);
    else if (tabular) para.push(l.text);
    else if (para.length && !para[para.length - 1]!.startsWith("- ")) para[para.length - 1] += ` ${l.text}`;
    else if (para.length && para[para.length - 1]!.startsWith("- ") && gap <= lineGap * 1.15 && !NUMBERED.test(l.text)) para[para.length - 1] += ` ${l.text}`;
    else para.push(l.text);
    prev = l;
  }
  flush();
  return blocks;
}
