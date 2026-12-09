import { AsyncLocalStorage } from "node:async_hooks";
import { ToolError } from "./errors.js";

/**
 * Which upstream endpoints one tool call used, for the "how I got this answer" view.
 * Only the path TEMPLATE is recorded (e.g. GET /orders/{orderId}),
 * never the filled path, query values or bodies.
 */
export interface EndpointSpan {
  /** "GET /path/{param}" */
  endpoint: string;
  /** ms from the start of the tool call. */
  startMs: number;
  durationMs: number;
  /** HTTP status of the last attempt; null when no HTTP request was made (mock, or not reached). */
  status: number | null;
  /** HTTP attempts, including retries; 0 when no HTTP request was made. */
  attempts: number;
  outcome: "ok" | "error";
  /** Rows or records returned, when the answer is a list or an envelope of lists. */
  items?: number;
}

export interface ToolTrace {
  endpoints: EndpointSpan[];
  /** Endpoints left out because of the cap. */
  dropped: number;
}

export const MAX_ENDPOINTS = 50;

interface Root { started: number; endpoints: EndpointSpan[]; dropped: number }
interface Frame { root: Root; attempts: { status: number | null }[] }
interface Store { root: Root; frame?: Frame }

const als = new AsyncLocalStorage<Store>();
const now = () => performance.now();

/** Run one tool call and collect the endpoints it used. Safe with concurrent calls and parallel requests. */
export async function collectTrace<T>(fn: () => Promise<T>): Promise<{ result: PromiseSettledResult<T>; trace: ToolTrace }> {
  const root: Root = { started: now(), endpoints: [], dropped: 0 };
  let result: PromiseSettledResult<T>;
  try {
    result = { status: "fulfilled", value: await als.run({ root }, fn) };
  } catch (reason) {
    result = { status: "rejected", reason };
  }
  const endpoints = [...root.endpoints].sort((a, b) => a.startMs - b.startMs);
  return { result, trace: { endpoints, dropped: root.dropped } };
}

/** Record one call to `endpoint` ("GET /path/{param}") around `fn`. Does nothing outside collectTrace. */
export async function withEndpoint<T>(endpoint: string, fn: () => Promise<T>): Promise<T> {
  const store = als.getStore();
  if (!store) return fn();
  const frame: Frame = { root: store.root, attempts: [] };
  const started = now();
  const done = (outcome: "ok" | "error", status: number | null, items?: number) => {
    const root = store.root;
    if (root.endpoints.length >= MAX_ENDPOINTS) {
      root.dropped++;
      return;
    }
    root.endpoints.push({
      endpoint,
      startMs: Math.max(0, Math.round(started - root.started)),
      durationMs: Math.max(0, Math.round(now() - started)),
      status,
      attempts: frame.attempts.length,
      outcome,
      ...(items === undefined ? {} : { items }),
    });
  };
  try {
    const value = await als.run({ root: store.root, frame }, fn);
    const last = frame.attempts.at(-1);
    done("ok", last ? last.status : null, itemsOf(value));
    return value;
  } catch (err) {
    const last = frame.attempts.at(-1);
    const status = err instanceof ToolError && err.upstreamStatus !== undefined ? err.upstreamStatus : last ? last.status : null;
    done("error", status);
    throw err;
  }
}

/** Called by HttpClient for every HTTP attempt (null status: no answer). */
export function recordAttempt(status: number | null): void {
  als.getStore()?.frame?.attempts.push({ status });
}

/** A list's length, or the length of the first list in an envelope. */
export function itemsOf(value: unknown): number | undefined {
  if (Array.isArray(value)) return value.length;
  if (typeof value === "boolean") return 1;
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) if (Array.isArray(v)) return v.length;
  }
  return undefined;
}
