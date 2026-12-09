import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ToolError, runTool } from "@mcp-skeleton/core";
import { postId } from "../schemas/common.js";
import { postShape, toPost } from "../schemas/post.js";
import { READ_ONLY, SERVER_NAME, type ToolDeps } from "./types.js";

export const GET_POST = "get_post";

export function registerGetPost(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    GET_POST,
    {
      title: "Get a post",
      description:
        "Retrieve ONE post by numeric id with its full text and author's user id. Use when the person names a post or " +
        "after list_posts to read one. For the author's details call get_user with user_id. Read-only.",
      inputSchema: { post_id: postId },
      outputSchema: postShape,
      annotations: READ_ONLY,
    },
    async (args) =>
      runTool({ server: SERVER_NAME, tool: GET_POST, audit: deps.audit }, args, async (a) => {
        const p = await deps.client.getPost(a.post_id);
        if (!p) throw new ToolError("not_found", `Post ${a.post_id} was not found in ${deps.apiName}.`);
        return toPost(p);
      }),
  );
}
