import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runTool } from "@mcp-skeleton/core";
import { page, pageSize, userId } from "../schemas/common.js";
import { postListShape, toPostSummary } from "../schemas/post.js";
import { READ_ONLY, SERVER_NAME, type ToolDeps } from "./types.js";

/*
 * A paged list. Asks the API for one row more than the page so has_more is exact without a count call.
 * Lists return summaries only; the model fetches one record with get_post for the details.
 */
export const LIST_POSTS = "list_posts";

export function registerListPosts(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    LIST_POSTS,
    {
      title: "List posts",
      description:
        "List posts (id, author's user id, title), optionally only those of one user, a page at a time. Use it to find " +
        "post ids or to see what a user wrote. For the full text of one post use get_post. Read-only.",
      inputSchema: { user_id: userId.optional().describe("Only posts by this user."), page, page_size: pageSize },
      outputSchema: postListShape,
      annotations: READ_ONLY,
    },
    async (args) =>
      runTool({ server: SERVER_NAME, tool: LIST_POSTS, audit: deps.audit }, args, async (a) => {
        const rows = await deps.client.listPosts({ userId: a.user_id, start: (a.page - 1) * a.page_size, limit: a.page_size + 1 });
        return {
          posts: rows.slice(0, a.page_size).map(toPostSummary),
          page: a.page,
          page_size: a.page_size,
          has_more: rows.length > a.page_size,
        };
      }),
  );
}
