/**
 * While an answer is still arriving, hold back a half-written table row or bold mark
 * so raw Markdown symbols never flash on screen. Finished text is returned unchanged.
 */
export function settleMarkdown(text: string, streaming: boolean): string {
  if (!streaming) return text;
  const lines = text.split("\n");
  const last = lines[lines.length - 1] ?? "";
  const inCode = (text.match(/^\s*```/gm)?.length ?? 0) % 2 === 1;
  if (inCode) return text;

  // The table the text ends with, if any: show it only once its header and divider are complete.
  let start = lines.length;
  while (start > 0 && /^\s*\|/.test(lines[start - 1]!)) start--;
  if (start < lines.length) {
    const block = lines.slice(start);
    const complete = block.slice(0, -1);
    const ready = complete.length >= 2 && /^\s*\|?\s*:?-{1,}/.test(complete[1]!);
    return [...lines.slice(0, start), ...(ready ? complete : [])].join("\n");
  }

  // An unclosed bold or code mark on the last line.
  let safe = last;
  for (const mark of ["**", "`"]) {
    if (safe.split(mark).length % 2 === 0) safe = safe.slice(0, safe.lastIndexOf(mark));
  }
  // A source mark that is still being written.
  safe = safe.replace(/\[(?:S[\dS, ]*)?$/, "");
  safe = safe.replace(/(^|\s)(\*{1,2}|#{1,6}|-)$/, "$1");
  return [...lines.slice(0, -1), safe].join("\n");
}
