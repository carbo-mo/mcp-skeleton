/**
 * Error taxonomy shared by every MCP server in this repo.
 *
 * Tool handlers throw ToolError; the tool runner converts it into a clean MCP
 * `isError` result. Upstream response bodies are never forwarded to the model.
 */
export type ToolErrorKind =
  | "invalid_input"
  | "not_found"
  | "forbidden"
  | "unauthenticated"
  | "conflict"
  | "rate_limited"
  | "upstream_unavailable"
  | "upstream_error";

/** Kinds where retrying the same call later may succeed. */
const RETRYABLE: ReadonlySet<ToolErrorKind> = new Set(["rate_limited", "upstream_unavailable"]);

export class ToolError extends Error {
  readonly kind: ToolErrorKind;
  /** Safe, user-facing message. Must not contain upstream payloads or secrets. */
  readonly safeMessage: string;
  readonly upstreamStatus?: number;

  constructor(kind: ToolErrorKind, safeMessage: string, opts: { upstreamStatus?: number; cause?: unknown } = {}) {
    super(safeMessage, { cause: opts.cause });
    this.name = "ToolError";
    this.kind = kind;
    this.safeMessage = safeMessage;
    this.upstreamStatus = opts.upstreamStatus;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

/** Map an upstream HTTP status to a ToolErrorKind. */
export function kindFromHttpStatus(status: number): ToolErrorKind {
  if (status === 400 || status === 422) return "invalid_input";
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status === 502 || status === 503 || status === 504) return "upstream_unavailable";
  return "upstream_error";
}

export function isToolError(err: unknown): err is ToolError {
  return err instanceof ToolError;
}
