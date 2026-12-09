import { ToolError, type HttpClient } from "@mcp-skeleton/core";
import type { ApiPost, ApiUser, ExampleClient, ListPostsQuery, RawRequest } from "./types.js";

const seg = encodeURIComponent;

/**
 * ExampleClient over the REST API (paths in docs/api-mapping.md). HttpClient adds auth headers,
 * timeouts and GET retries, and turns non-2xx answers into ToolError without echoing upstream bodies.
 * Write calls go through sendJson and are never retried.
 *
 * Upstream quirks belong here, documented, so tools and mappers see clean data. Examples you may need:
 * PascalCase bodies (wrap answers in camelizeKeys from core), 400 for "unknown id" (map to undefined).
 */
export class HttpExampleClient implements ExampleClient {
  constructor(private readonly http: HttpClient) {}

  async getUser(id: number): Promise<ApiUser | undefined> {
    return notFoundAsUndefined(this.http.getJson<ApiUser>(`/users/${seg(String(id))}`));
  }

  async listPosts(q: ListPostsQuery): Promise<ApiPost[]> {
    return this.http.getJson<ApiPost[]>("/posts", { userId: q.userId, _start: q.start, _limit: q.limit });
  }

  async getPost(id: number): Promise<ApiPost | undefined> {
    return notFoundAsUndefined(this.http.getJson<ApiPost>(`/posts/${seg(String(id))}`));
  }

  async updatePost(post: ApiPost): Promise<ApiPost> {
    return this.http.sendJson<ApiPost>("PUT", `/posts/${seg(String(post.id))}`, post);
  }

  async sendRequest(r: RawRequest): Promise<{ status: number; body: unknown }> {
    return this.http.sendOnce(r.method, r.path, r.query, r.body);
  }
}

/** A 404 is an answer ("no such record"), not a failure: the tool reports it precisely. */
async function notFoundAsUndefined<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof ToolError && err.kind === "not_found") return undefined;
    throw err;
  }
}
