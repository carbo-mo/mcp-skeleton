import { withEndpoint } from "@mcp-skeleton/core";
import type { ExampleClient } from "./types.js";

/**
 * The endpoint TEMPLATE each method calls (docs/api-mapping.md). Filled paths and values are never recorded.
 * Adding a client method? Add its template here too: the compiler insists.
 */
export const ENDPOINTS: Record<Exclude<keyof ExampleClient, "sendRequest">, string> = {
  getUser: "GET /users/{id}",
  listPosts: "GET /posts",
  getPost: "GET /posts/{id}",
  updatePost: "PUT /posts/{id}",
};

/** Records every call of `client` (mock or HTTP) as an endpoint span of the current tool call. */
export function tracedClient(client: ExampleClient): ExampleClient {
  const traced: Record<string, unknown> = {
    sendRequest: (r: Parameters<ExampleClient["sendRequest"]>[0]) => withEndpoint(r.endpoint ?? `${r.method} (request from the spec)`, () => client.sendRequest(r)),
  };
  for (const [name, endpoint] of Object.entries(ENDPOINTS)) {
    const fn = (client as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name]!.bind(client);
    traced[name] = (...a: unknown[]) => withEndpoint(endpoint, () => fn(...a));
  }
  return traced as unknown as ExampleClient;
}
