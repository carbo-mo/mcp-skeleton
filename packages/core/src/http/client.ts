import { ToolError, kindFromHttpStatus } from "../errors.js";
import type { TokenProvider } from "../auth/token-provider.js";
import { recordAttempt } from "../trace.js";

export interface HttpClientOptions {
  baseUrl: string;
  tokenProvider: TokenProvider;
  timeoutMs?: number;
  /** Retries for idempotent (GET) requests on network errors / 502-504 / 429. */
  maxRetries?: number;
  /** Human-readable upstream name used in safe error messages, e.g. "Billing API". */
  upstreamName: string;
  fetchImpl?: typeof fetch;
  defaultHeaders?: Record<string, string>;
}

export type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";
export type HttpMethod = "GET" | WriteMethod;
export type QueryValue = string | number | boolean | undefined | null;

/**
 * Minimal JSON HTTP client for upstream REST APIs.
 * - Timeouts via AbortSignal
 * - Retries with backoff for GET only (writes are never retried automatically)
 * - Converts failures into ToolError without leaking upstream bodies
 */
export class HttpClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: HttpClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async getJson<T>(path: string, query?: Record<string, QueryValue>): Promise<T> {
    const url = this.buildUrl(path, query);
    let attempt = 0;
    for (;;) {
      try {
        return await this.send<T>("GET", url);
      } catch (err) {
        const retryable = err instanceof ToolError && err.retryable;
        if (!retryable || attempt >= this.maxRetries) throw err;
        attempt++;
        await sleep(200 * 2 ** (attempt - 1));
      }
    }
  }

  async postJson<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    return this.send<T>("POST", this.buildUrl(path), body, headers);
  }

  /** Any write. Sent once, never retried: a timeout may still have changed data upstream. */
  async sendJson<T>(method: WriteMethod, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    return this.send<T>(method, this.buildUrl(path), body, headers);
  }

  /** Sent once, never retried. Returns the status and body even for an error status. */
  async sendOnce(method: HttpMethod, path: string, query?: Record<string, QueryValue>, body?: unknown): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = { Accept: "application/json", ...this.opts.defaultHeaders, ...(await this.authHeaders()) };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      const res = await this.fetchImpl(this.buildUrl(path, query), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(this.timeoutMs) });
      recordAttempt(res.status);
      if (res.status === 401) this.opts.tokenProvider.invalidate?.();
      const text = await res.text();
      try {
        return { status: res.status, body: text ? JSON.parse(text) : null };
      } catch {
        return { status: res.status, body: text };
      }
    } catch (cause) {
      recordAttempt(null);
      throw new ToolError("upstream_unavailable", `${this.opts.upstreamName} did not answer.`, { cause });
    }
  }

  /** Nothing was sent when this fails, so it is a clean "unauthenticated", never "may have worked". */
  private async authHeaders(): Promise<Record<string, string>> {
    try {
      return await this.opts.tokenProvider.getAuthHeaders();
    } catch (cause) {
      throw new ToolError("unauthenticated", `The MCP server could not authenticate with ${this.opts.upstreamName}.`, { cause });
    }
  }

  private buildUrl(path: string, query?: Record<string, QueryValue>): URL {
    const url = new URL(this.baseUrl + (path.startsWith("/") ? path : `/${path}`));
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
    return url;
  }

  private async send<T>(method: string, url: URL, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
    const name = this.opts.upstreamName;
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...this.opts.defaultHeaders,
      ...(await this.authHeaders()),
      ...extraHeaders,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (cause) {
      recordAttempt(null);
      const timedOut = cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError");
      throw new ToolError(
        "upstream_unavailable",
        timedOut ? `${name} did not respond in time.` : `${name} could not be reached.`,
        { cause },
      );
    }

    recordAttempt(res.status);
    if (res.status === 401) this.opts.tokenProvider.invalidate?.();
    if (!res.ok) {
      // Drain the body but never surface it: it may contain internal details.
      await res.text().catch(() => undefined);
      const kind = kindFromHttpStatus(res.status);
      throw new ToolError(kind, safeMessageFor(kind, name), { upstreamStatus: res.status });
    }

    if (res.status === 204) return undefined as T;
    try {
      return (await res.json()) as T;
    } catch (cause) {
      throw new ToolError("upstream_error", `${name} returned an unreadable response.`, { cause });
    }
  }
}

function safeMessageFor(kind: ReturnType<typeof kindFromHttpStatus>, name: string): string {
  switch (kind) {
    case "invalid_input": return `${name} rejected the request as invalid.`;
    case "unauthenticated": return `The MCP server could not authenticate with ${name}.`;
    case "forbidden": return `You are not permitted to access this ${name} record.`;
    case "not_found": return `The requested ${name} record was not found.`;
    case "conflict": return `${name} reported a conflict with the current state of the record.`;
    case "rate_limited": return `${name} is rate-limiting requests; try again shortly.`;
    case "upstream_unavailable": return `${name} is temporarily unavailable.`;
    default: return `${name} returned an unexpected error.`;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
