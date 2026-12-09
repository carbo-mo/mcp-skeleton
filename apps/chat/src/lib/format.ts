/** Formatting shared by cards, tables and charts. */
export const DASH = "—";

export function fmtDate(iso: unknown, withTime = true): string {
  if (typeof iso !== "string" || !iso) return DASH;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = new Date(dateOnly ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, withTime && !dateOnly ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" });
}

export function fmtMoney(amount: unknown, currency: unknown): string {
  if (typeof amount !== "number") return DASH;
  if (typeof currency === "string" && /^[A-Z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
    } catch {
      // fall through
    }
  }
  return `${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}${typeof currency === "string" ? ` ${currency}` : ""}`;
}

export const fmtNum = (v: unknown) => (typeof v === "number" ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : DASH);
export const fmtShort = (v: number) => v.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 1 });
export const txt = (v: unknown) => (typeof v === "string" && v ? v : DASH);
export const todayIso = () => new Date().toISOString().slice(0, 10);

/** One CSV cell. Text that a spreadsheet would run as a formula is made plain; real numbers are kept. */
export function csvCell(value: string): string {
  const isNumber = /^-?\d[\d\s.,]*$/.test(value);
  const safe = !isNumber && /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const toCsv = (head: string[], rows: string[][]) => [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
