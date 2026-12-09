/** Safe to import in the browser (no server code). */
export const OPEN_SOURCE = "open_source";
export interface Source { id: string; document: string; section: string; pages?: number[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const MARK = /\[(S\d+(?:\s*,\s*S\d+)*)\](?!\()/g;

export function sourcesOf(data: unknown): Source[] {
  if (!isObj(data) || !Array.isArray(data.sources)) return [];
  // Answers saved before passages had ids are skipped.
  return data.sources.filter(isObj).filter((s) => typeof s.id === "string" && /^S\d+$/.test(s.id)).map((s) => ({
    id: String(s.id),
    document: String(s.document ?? ""),
    section: String(s.section ?? ""),
    ...(Array.isArray(s.pages) && s.pages.every((p) => typeof p === "number") && s.pages.length ? { pages: s.pages as number[] } : {}),
  }));
}

export const sourcesIn = (tools: readonly { name: string; data?: unknown }[]): Source[] => tools.flatMap((t) => (t.name === "search_docs" ? sourcesOf(t.data) : []));

/** Passages the answer really points at. Marks for passages that were never found do not count. */
export function citedIds(text: string, sources: readonly Source[]): string[] {
  const known = new Set(sources.map((s) => s.id));
  const found = new Set<string>();
  for (const m of text.matchAll(MARK)) for (const id of m[1]!.split(/\s*,\s*/)) if (known.has(id)) found.add(id);
  return [...found];
}

const swap = (text: string, sources: readonly Source[], view: (s: Source) => string) =>
  text.replace(MARK, (_all, ids: string) => ids.split(/\s*,\s*/).flatMap((id) => sources.filter((s) => s.id === id).slice(0, 1)).map(view).join(" "));

/** For the screen: each mark becomes a link to its passage. Unknown marks disappear. */
export const linkCitations = (text: string, sources: readonly Source[]) => swap(text, sources, (s) => `[${s.id}](#source-${s.id})`);
/** For copying: the document's name in place of the mark. */
export const plainCitations = (text: string, sources: readonly Source[]) =>
  swap(text, sources, (s) => `(${s.document}${s.section ? `, ${s.section}` : ""}${s.pages?.length && !/^Page \d+$/.test(s.section) ? `, p. ${s.pages[0]}` : ""})`);
