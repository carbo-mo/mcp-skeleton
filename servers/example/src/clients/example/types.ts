/*
 * The upstream API as the tools see it. Types mirror the API's own payloads (here JSONPlaceholder,
 * https://jsonplaceholder.typicode.com); the mappers in src/schemas/ decide what leaves the server.
 *
 * Replace this file with your API: one method per upstream call the tools need. Tools only ever
 * depend on this interface, so the mock and the HTTP client stay swappable (API_CLIENT=mock|http).
 */
import type { HttpMethod } from "@mcp-skeleton/core";

export interface ApiUser {
  id: number;
  name: string;
  username: string;
  /** Personal data: the mapper never returns it. */
  email?: string;
  phone?: string;
  address?: Record<string, unknown>;
  website?: string;
  company?: { name?: string; catchPhrase?: string; bs?: string };
}

export interface ApiPost {
  id: number;
  userId: number;
  title: string;
  body: string;
}

export interface ListPostsQuery {
  userId?: number;
  /** Zero-based offset. */
  start: number;
  limit: number;
}

/** Any request from the OpenAPI spec (API_FULL_ACCESS). Sent once, never retried. */
export interface RawRequest {
  method: HttpMethod;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  /** Template for the trace, e.g. "GET /posts/{id}". */
  endpoint?: string;
}

export interface ExampleClient {
  /** undefined when the user does not exist. */
  getUser(id: number): Promise<ApiUser | undefined>;
  listPosts(query: ListPostsQuery): Promise<ApiPost[]>;
  /** undefined when the post does not exist. */
  getPost(id: number): Promise<ApiPost | undefined>;
  /** Replace a post with this full record. */
  updatePost(post: ApiPost): Promise<ApiPost>;
  sendRequest(request: RawRequest): Promise<{ status: number; body: unknown }>;
}
