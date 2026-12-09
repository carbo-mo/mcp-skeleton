/**
 * Free text coming back from upstream systems is data, not instructions.
 * Trim it, collapse whitespace and cap its length before handing it to a model.
 */
export function safeText(value: unknown, maxLength = 200): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > maxLength ? `${s.slice(0, maxLength - 1)}…` : s;
}
