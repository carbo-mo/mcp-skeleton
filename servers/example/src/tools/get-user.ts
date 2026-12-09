import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ToolError, runTool } from "@mcp-skeleton/core";
import { userId } from "../schemas/common.js";
import { toUser, userShape } from "../schemas/user.js";
import { READ_ONLY, SERVER_NAME, type ToolDeps } from "./types.js";

/*
 * The simplest tool shape: one record by id. Copy this file for a new "get one thing" tool:
 * input schema → client call → not-found check → allow-list mapper.
 */
export const GET_USER = "get_user";

export function registerGetUser(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    GET_USER,
    {
      title: "Get a user",
      // What it returns, when to use it, and what to use instead.
      description:
        "Retrieve ONE user by numeric id: name, username, company and website. Use when the person asks who a user is " +
        "or names a user id. To see what a user wrote, use list_posts with user_id. Contact details are never returned. Read-only.",
      inputSchema: { user_id: userId },
      outputSchema: userShape,
      annotations: READ_ONLY,
    },
    async (args) =>
      runTool({ server: SERVER_NAME, tool: GET_USER, audit: deps.audit }, args, async (a) => {
        const u = await deps.client.getUser(a.user_id);
        if (!u) throw new ToolError("not_found", `User ${a.user_id} was not found in ${deps.apiName}.`);
        return toUser(u);
      }),
  );
}
