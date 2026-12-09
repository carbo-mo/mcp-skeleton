import type { DocPassage, DocSearcher } from "./types.js";

const PASSAGES: DocPassage[] = [
  { document: "User-Guide.pdf", kind: "guide", section: "Posts › Publishing a post", pages: [1], text: "A post is published as soon as it is saved. | Status | Meaning |\n| Draft | Not visible |", score: 0.9 },
  { document: "endpoint-guide.md", kind: "internal", section: "Endpoint guide › From a post to its author", pages: [], text: "1. get_post with the post id.\n2. get_user with the post's user_id.", score: 0.8 },
];

/** Keyword match over a few fixed passages, for tests and the mock client. */
export class MockDocSearcher implements DocSearcher {
  async search(query: string, opts: { kinds?: string[]; limit?: number }) {
    const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 1);
    const hits = PASSAGES.filter((p) => !opts.kinds?.length || opts.kinds.includes(p.kind)).filter((p) => words.some((w) => `${p.section} ${p.text}`.toLowerCase().includes(w)));
    return { mode: "keywords", hits: hits.slice(0, opts.limit ?? 6) };
  }
}
