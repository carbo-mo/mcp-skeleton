import { ToolError } from "@mcp-skeleton/core";
import type { ApiPost, ApiUser, ExampleClient, ListPostsQuery, RawRequest } from "./types.js";

/** Sample data, shaped like the real API. Keep it small and obviously fake. */
export const USERS: ApiUser[] = [
  { id: 1, name: "Ada Example", username: "ada", email: "ada@example.com", phone: "+27 21 000 0001", website: "ada.example", company: { name: "Example Labs" } },
  { id: 2, name: "Ben Sample", username: "ben", email: "ben@example.com", phone: "+27 21 000 0002", website: "ben.example", company: { name: "Sample & Co" } },
];

const POSTS: ApiPost[] = [
  { id: 1, userId: 1, title: "Getting started", body: "First post by Ada." },
  { id: 2, userId: 1, title: "Second thoughts", body: "Another post by Ada." },
  { id: 3, userId: 1, title: "Third time", body: "Ada again." },
  { id: 4, userId: 2, title: "Hello from Ben", body: "Ben's only post." },
];

export interface MockExampleClientOptions {
  /** Make every call fail with this error (tests of error handling). */
  failWith?: ToolError;
  /** Make updatePost accept the request but change nothing (tests of the read-back check). */
  ignoreWrites?: boolean;
}

/** In-memory ExampleClient: no network. Default for local development and tests (API_CLIENT=mock). */
export class MockExampleClient implements ExampleClient {
  private readonly posts = POSTS.map((p) => ({ ...p }));
  constructor(private readonly opts: MockExampleClientOptions = {}) {}

  private check(): void {
    if (this.opts.failWith) throw this.opts.failWith;
  }

  async getUser(id: number): Promise<ApiUser | undefined> {
    this.check();
    const u = USERS.find((x) => x.id === id);
    return u && structuredClone(u);
  }

  async listPosts(q: ListPostsQuery): Promise<ApiPost[]> {
    this.check();
    return this.posts.filter((p) => q.userId === undefined || p.userId === q.userId).slice(q.start, q.start + q.limit).map((p) => ({ ...p }));
  }

  async getPost(id: number): Promise<ApiPost | undefined> {
    this.check();
    const p = this.posts.find((x) => x.id === id);
    return p && { ...p };
  }

  async updatePost(post: ApiPost): Promise<ApiPost> {
    this.check();
    const i = this.posts.findIndex((x) => x.id === post.id);
    if (i < 0) throw new ToolError("not_found", "The requested Example API record was not found.", { upstreamStatus: 404 });
    if (!this.opts.ignoreWrites) this.posts[i] = { ...post };
    return { ...post };
  }

  async sendRequest(r: RawRequest): Promise<{ status: number; body: unknown }> {
    this.check();
    return { status: 200, body: { mock: true, method: r.method, path: r.path } };
  }
}
