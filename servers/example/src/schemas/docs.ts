import { z } from "zod";
import { safeText } from "@mcp-skeleton/core";
import type { DocPassage } from "../clients/docs/types.js";

const MAX_PASSAGE = 4000;

export const passageShape = {
  document: z.string(),
  kind: z.string(),
  section: z.string().nullable(),
  pages: z.array(z.number().int()),
  text: z.string(),
  score: z.number(),
};

export const searchDocsShape = {
  mode: z.string(),
  notice: z.string(),
  passages: z.array(z.object(passageShape)),
};

/** Passage text keeps its line breaks (tables, steps) but loses control characters, and is capped. */
function passageText(s: string): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > MAX_PASSAGE ? `${t.slice(0, MAX_PASSAGE - 1)}…` : t;
}

/** Explicit allow-list: only these fields leave the server. */
export function toPassage(p: DocPassage): z.infer<z.ZodObject<typeof passageShape>> {
  return {
    document: safeText(p.document, 200) ?? "",
    kind: safeText(p.kind, 20) ?? "",
    section: safeText(p.section, 300),
    pages: p.pages.filter((n) => Number.isInteger(n) && n > 0).slice(0, 50),
    text: passageText(p.text),
    score: Number.isFinite(p.score) ? Math.round(p.score * 1000) / 1000 : 0,
  };
}
