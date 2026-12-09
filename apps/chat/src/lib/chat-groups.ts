import type { ConversationSummary } from "./types";

/** Chats by day, newest first, filtered by title. */
export function groupChats(chats: ConversationSummary[], search: string, now = new Date()): { name: string; chats: ConversationSummary[] }[] {
  const q = search.trim().toLowerCase();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const groups = [{ name: "Today", chats: [] as ConversationSummary[] }, { name: "Yesterday", chats: [] as ConversationSummary[] }, { name: "Earlier", chats: [] as ConversationSummary[] }];
  for (const c of chats) {
    if (q && !c.title.toLowerCase().includes(q)) continue;
    const t = Date.parse(c.updatedAt);
    groups[t >= start ? 0 : t >= yesterday ? 1 : 2]!.chats.push(c);
  }
  return groups.filter((g) => g.chats.length);
}
