import type { Fact } from "./types";
import { TRACE_SHOWN_ARGS } from "../../config/app";

/**
 * The trace allow-list. Deny by default: a value reaches a span only if its name is listed here.
 * Project ids the cards already show are listed in config/app.ts (TRACE_SHOWN_ARGS); request bodies,
 * API parameter values, change ids and write keys never are.
 */
export const HIDDEN = "hidden for privacy";

const SHOWN = new Set([
  ...TRACE_SHOWN_ARGS,
  "source",
  "limit",
  "request_id",
  "search",
  // show_chart
  "title",
  "list",
  "label_field",
  "measure",
  "value_field",
  "kind",
  // read_attachment
  "part",
]);

const MAX_TEXT = 120;

/** Plain text, one line, no control characters, capped. Shown as data, never as markup. */
export function clean(v: unknown, max = MAX_TEXT): string {
  // eslint-disable-next-line no-control-regex
  const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function fact(v: unknown): Fact {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return clean(v);
  return HIDDEN;
}

/** A tool call's arguments as span facts: listed names keep their value, everything else is hidden. */
export function safeArgs(args: Record<string, unknown>): Record<string, Fact> {
  const out: Record<string, Fact> = {};
  for (const [k, v] of Object.entries(args).slice(0, 20)) {
    const key = clean(k, 40);
    out[key] = SHOWN.has(k) ? fact(v) : HIDDEN;
  }
  return out;
}

/**
 * Literal path segments are plain words (letters, "-" and "_"); parameters are {names}. A filled value (an id,
 * an email, a code with digits) does not match, so a path holding one is refused, not shown.
 * shortcut: segments with digits (e.g. "/v2/") are refused too; allow them here if your API's templates use them.
 */
const SEGMENT = /^(\{[A-Za-z][A-Za-z0-9_]{0,40}\}|[A-Za-z][A-Za-z_-]*)$/;

/** An endpoint TEMPLATE ("GET /posts/{id}"), or a safe placeholder. */
export function safeEndpoint(v: unknown): string {
  if (typeof v !== "string" || v.length > 200) return "endpoint not named";
  const m = /^(GET|POST|PUT|PATCH|DELETE) \/(.*)$/.exec(v);
  if (!m) return "endpoint not named";
  const segments = m[2]!.split("/");
  return segments.every((x) => x !== "" && SEGMENT.test(x)) ? v : "endpoint not named";
}

/** A number of milliseconds, or null when it is not a sane measurement. */
export function ms(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 3_600_000 ? Math.round(v) : null;
}
