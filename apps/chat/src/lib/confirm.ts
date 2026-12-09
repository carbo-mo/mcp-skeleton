import { connectMcp, type ToolCallOutcome } from "./mcp";

/** The apply tools the interface may call: `apply_` + a plain tool name. */
export const APPLY_TOOL = /^apply_[a-z0-9_]{1,60}$/;

export function writeKey(env: Record<string, string | undefined> = process.env): string | undefined {
  const key = env.WRITE_KEY;
  return key && key.length >= 32 ? key : undefined;
}

export async function applyPrepared(mcpUrl: string, tool: string, changeId: string, key: string): Promise<ToolCallOutcome> {
  if (!APPLY_TOOL.test(tool)) throw new Error("Not an apply tool");
  const host = await connectMcp(mcpUrl);
  try {
    // WRITE_KEY goes only to an apply tool the server really has, paired with a prepare tool the assistant can use.
    if (!host.internalTools.includes(tool) || !host.tools.some((t) => t.name === tool.replace(/^apply_/, "prepare_"))) {
      return { ok: false, text: "Not an apply tool.", error: "This change can't be confirmed here." };
    }
    return await host.callInternal(tool, { change_id: changeId, write_key: key });
  } finally {
    await host.close().catch(() => {});
  }
}
