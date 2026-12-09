import type { LlmMessage } from "../agent";

const REF = "attachment:";

export type LoadAttachment = (id: string) => { mime: string; bytes: Uint8Array } | undefined;

/**
 * The stored history holds `attachment:<id>` references, never file data. Swap them for data URLs just
 * before a model call. A file that is gone (conversation deleted, disk lost) becomes a short note.
 */
export function hydrateAttachments(messages: LlmMessage[], load: LoadAttachment): LlmMessage[] {
  const dataUrl = (ref: string) => {
    const f = load(ref.slice(REF.length));
    return f ? `data:${f.mime};base64,${Buffer.from(f.bytes).toString("base64")}` : undefined;
  };
  const gone = { type: "input_text" as const, text: "[An attached file is no longer available.]" };
  return messages.map((m) => {
    if (!("role" in m) || m.role !== "user" || !Array.isArray(m.content)) return m;
    if (!m.content.some((p) => (p.type === "input_image" && p.image_url?.startsWith(REF)) || (p.type === "input_file" && p.file_data?.startsWith(REF)))) return m;
    const content = m.content.map((p) => {
      if (p.type === "input_image" && p.image_url?.startsWith(REF)) {
        const url = dataUrl(p.image_url);
        return url ? { ...p, image_url: url } : gone;
      }
      if (p.type === "input_file" && p.file_data?.startsWith(REF)) {
        const url = dataUrl(p.file_data);
        return url ? { ...p, file_data: url } : gone;
      }
      return p;
    });
    return { ...m, content } as LlmMessage;
  });
}
