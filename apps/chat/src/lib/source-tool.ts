import { OPEN_SOURCE, sourcesIn, sourcesOf } from "./citations";
import type { FunctionTool, ToolCallOutcome, ToolHost } from "./mcp";
import type { ToolEvent } from "./types";

const tool: FunctionTool = {
  type: "function",
  name: OPEN_SOURCE,
  description:
    "Open one source from this conversation on the user's screen. Use it ONLY when the user asks to open, click or show a source or " +
    'card, such as "click S1". It shows the document and section names, not the document itself.',
  parameters: { type: "object", properties: { id: { type: "string", description: 'The id of the source, like "S1".' } }, required: ["id"], additionalProperties: false },
  strict: false,
};

/** Lets the assistant open a source in the interface. Only sources really found in this chat can be opened. */
export function withSources(host: ToolHost, earlier: readonly ToolEvent[]): ToolHost {
  const known = new Map(sourcesIn(earlier).map((s) => [s.id, s]));
  return {
    tools: [...host.tools, tool],
    close: () => host.close(),
    call: async (name, args): Promise<ToolCallOutcome> => {
      if (name !== OPEN_SOURCE) {
        const r = await host.call(name, args);
        if (r.ok && name === "search_docs") for (const s of sourcesOf(r.data)) known.set(s.id, s);
        return r;
      }
      const s = known.get(String(args.id ?? "").trim().toUpperCase());
      if (!s) return { ok: false, text: "There is no source with that id in this conversation.", error: "That source isn't in this chat." };
      return { ok: true, data: { id: s.id }, text: JSON.stringify({ opened: s.id, document: s.document, section: s.section }) };
    },
  };
}
