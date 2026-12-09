import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * A change the assistant prepared, waiting for a person to press Confirm. `kind` says which apply_* tool
 * may use it, so a change prepared by one tool can never be applied by another.
 */
export interface PreparedWrite {
  kind: string;
  data: unknown;
}

interface Held {
  id: string;
  expiresAt: number;
}

export const TTL_MS = 10 * 60 * 1000;
/** Shared by every prepare_* tool: when full, the oldest prepared change (of any kind) is dropped first. */
const MAX_PENDING = 200;

/** Prepared changes waiting for a person. In memory: a restart cancels them all, which is the safe outcome. */
export class Pending<T extends object = PreparedWrite> {
  private readonly items = new Map<string, T & Held>();
  private readonly busy = new Set<string>();
  constructor(private readonly now: () => number = Date.now) {}

  add(p: T): T & Held {
    for (const [id, item] of this.items) if (item.expiresAt <= this.now()) this.items.delete(id);
    if (this.items.size >= MAX_PENDING) this.items.delete(this.items.keys().next().value!);
    const item = { ...p, id: randomUUID(), expiresAt: this.now() + TTL_MS };
    this.items.set(item.id, item);
    return item;
  }

  /**
   * Single use: a second call with the same id gets nothing, so a change can never be sent twice.
   * An item `accept` rejects is left in place and reported as unknown.
   */
  take(id: string, accept: (item: T) => boolean = () => true): (T & Held) | undefined {
    const item = this.items.get(id);
    if (item && !accept(item)) return undefined;
    this.items.delete(id);
    return item && item.expiresAt > this.now() ? item : undefined;
  }

  /** One write per record at a time. */
  lock(key: string): boolean {
    if (this.busy.has(key)) return false;
    this.busy.add(key);
    return true;
  }
  unlock(key: string): void {
    this.busy.delete(key);
  }
}

/** Take a prepared write of this kind. Another kind's id is treated as unknown and is not consumed. */
export function takeWrite<D>(pending: Pending, id: string, kind: string): D | undefined {
  return pending.take(id, (w) => w.kind === kind)?.data as D | undefined;
}

const sha = (v: string) => createHash("sha256").update(v).digest();

export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(sha(a), sha(b));
}

/** Sorted keys, so key order never matters. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

export const fingerprint = (v: unknown) => sha(stable(v)).toString("hex");
