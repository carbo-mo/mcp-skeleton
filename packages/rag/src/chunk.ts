import type { Block, Chunk, DocKind } from "./types.js";
import { documentTitle, tokens } from "./text.js";

export interface ChunkOptions {
  /** Upper size of a passage. */
  maxTokens?: number;
  /** Sections smaller than this are merged with the next small (level 3+) section. */
  minTokens?: number;
  /** Text carried into the next passage when one section is split. */
  overlapTokens?: number;
}

const DEFAULTS = { maxTokens: 550, minTokens: 120, overlapTokens: 70 };

const isTable = (t: string) => {
  const lines = t.split("\n");
  return lines.length >= 3 && lines[0]!.trimStart().startsWith("|") && /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(lines[1]!);
};

/** Split text that is too long: tables by rows (header repeated), prose by paragraph, line, then sentence. */
export function splitLong(text: string, max: number): string[] {
  if (tokens(text) <= max) return [text];
  if (isTable(text)) {
    const [head, sep, ...rows] = text.split("\n");
    const out: string[] = [];
    let cur: string[] = [];
    for (const r of rows) {
      if (cur.length && tokens([head, sep, ...cur, r].join("\n")) > max) {
        out.push([head, sep, ...cur].join("\n"));
        cur = [];
      }
      cur.push(r);
    }
    if (cur.length) out.push([head, sep, ...cur].join("\n"));
    return out;
  }
  for (const sep of [/\n\n+/, /\n/, /(?<=[.!?;:])\s+/]) {
    const parts = text.split(sep).filter((p) => p.trim());
    if (parts.length < 2) continue;
    const joiner = sep.source === "\\n\\n+" ? "\n\n" : sep.source === "\\n" ? "\n" : " ";
    const out: string[] = [];
    let cur = "";
    for (const p of parts) {
      const next = cur ? `${cur}${joiner}${p}` : p;
      if (cur && tokens(next) > max) {
        out.push(cur);
        cur = p;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out.flatMap((p) => splitLong(p, max));
  }
  // One enormous word run: cut by characters.
  const size = max * 4;
  return Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));
}

/**
 * Turn a document's blocks into passages that follow its structure:
 * - a new level-1 or level-2 heading always starts a new passage;
 * - small level-3+ sections are merged until the passage is big enough;
 * - long sections are split at paragraphs (tables by rows), with a short overlap;
 * - every passage keeps its heading path and pages.
 */
export function chunkBlocks(blocks: Block[], document: string, kind: DocKind, options: ChunkOptions = {}): Chunk[] {
  const { maxTokens, minTokens, overlapTokens } = { ...DEFAULTS, ...options };
  const out: Chunk[] = [];
  const path: string[] = [];
  let cur: { path: string[]; parts: string[]; pages: Set<number>; size: number } | undefined;

  const start = () => (cur = { path: path.filter(Boolean), parts: [], pages: new Set(), size: 0 });
  const flush = (carry?: string, carryPage?: number) => {
    if (cur?.parts.length) {
      const text = cur.parts.join("\n\n").trim();
      if (text) out.push({ document, kind, sectionPath: cur.path, pages: [...cur.pages].sort((a, b) => a - b), chunkNo: out.length, text });
    }
    const keepPath = cur?.path;
    start();
    if (carry && keepPath) {
      cur!.path = keepPath;
      cur!.parts.push(carry);
      cur!.size = tokens(carry);
      if (carryPage) cur!.pages.add(carryPage);
    }
  };
  const add = (text: string, page?: number) => {
    if (!cur) start();
    cur!.parts.push(text);
    cur!.size += tokens(text);
    if (page) cur!.pages.add(page);
  };

  for (const b of blocks) {
    if (b.type === "heading") {
      const level = Math.max(1, b.level);
      const has = !!cur?.parts.length;
      // Small subsections are merged; a tiny section (a heading and one line) is merged even across level 2.
      const merge = has && ((level >= 3 && cur!.size < minTokens) || (level >= 2 && cur!.size < minTokens / 2));
      if (merge) {
        // Name the section being merged in the text, unless the passage already starts with its title.
        const own = cur!.path[cur!.path.length - 1];
        if (own && !cur!.parts[0]!.startsWith("#")) cur!.parts.unshift(`${"#".repeat(Math.min(cur!.path.length, 6))} ${own}`);
        add(`${"#".repeat(Math.min(level, 6))} ${b.text}`, b.page);
      } else {
        flush();
      }
      path.length = level - 1;
      path[level - 1] = b.text;
      const now = path.filter(Boolean);
      if (merge) {
        // The passage now spans several sections: keep the path they share.
        let n = 0;
        while (n < cur!.path.length && n < now.length && cur!.path[n] === now[n]) n++;
        cur!.path = cur!.path.slice(0, n);
      } else cur!.path = now;
      continue;
    }
    // Work paragraph by paragraph, so a split section can carry its last paragraph over.
    const pieces =
      b.atomic && tokens(b.text) <= maxTokens * 1.5
        ? [b.text]
        : isTable(b.text)
          ? splitLong(b.text, maxTokens)
          : b.text.split(/\n\n+/).flatMap((p) => splitLong(p, maxTokens));
    for (const piece of pieces) {
      if (cur && cur.parts.length && cur.size + tokens(piece) > maxTokens) {
        const last = cur.parts[cur.parts.length - 1]!;
        const carry = !b.atomic && !isTable(last) && tokens(last) <= overlapTokens ? last : undefined;
        flush(carry, carry ? b.page : undefined);
      }
      add(piece, b.page);
    }
  }
  flush();
  // Fold scraps (a stray line at a section end) into the passage before, or after if it is first.
  const merged: Chunk[] = [];
  for (const c of out) {
    const prev = merged[merged.length - 1];
    if (prev && tokens(c.text) < 30) {
      prev.text = `${prev.text}\n\n${c.text}`;
      prev.pages = [...new Set([...prev.pages, ...c.pages])].sort((a, b) => a - b);
    } else merged.push({ ...c });
  }
  if (merged.length > 1 && tokens(merged[0]!.text) < 30) {
    const [first, second] = merged;
    second!.text = `${first!.text}\n\n${second!.text}`;
    second!.pages = [...new Set([...first!.pages, ...second!.pages])].sort((a, b) => a - b);
    merged.shift();
  }
  return merged.map((c, i) => ({ ...c, chunkNo: i }));
}

/** The text that is embedded and reranked: the passage with where it comes from. */
export function contextText(c: Pick<Chunk, "document" | "sectionPath" | "pages" | "text">): string {
  const where = [documentTitle(c.document), ...c.sectionPath].join(" › ");
  const pages = c.pages.length ? ` (page ${c.pages[0]}${c.pages.length > 1 ? `–${c.pages[c.pages.length - 1]}` : ""})` : "";
  return `${where}${pages}\n\n${c.text}`;
}
