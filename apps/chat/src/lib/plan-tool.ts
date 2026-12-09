import { z } from "zod";
import type { FunctionTool, ToolCallOutcome, ToolHost } from "./mcp";
import { SHOW_PLAN } from "./plan";

const input = z.object({ steps: z.array(z.object({ label: z.string().trim().min(1).max(60), tool: z.string() })).min(2).max(6) });

/** Lets the assistant show its plan. It only draws: progress comes from the calls that follow. */
export function withPlan(host: ToolHost): ToolHost {
  const names = host.tools.map((t) => t.name);
  const tool: FunctionTool = {
    type: "function",
    name: SHOW_PLAN,
    description:
      "Show the user your plan BEFORE the first lookup, when you expect to make 2 or more calls. One step per call, in order. " +
      "Skip it when one call is enough. Call it again only if the plan really changes; then list only the steps still to do.",
    parameters: {
      type: "object",
      properties: {
        steps: {
          type: "array", minItems: 2, maxItems: 6,
          items: {
            type: "object",
            properties: { label: { type: "string", description: "What this step finds out, in a few plain words (60 characters at most)." }, tool: { type: "string", enum: names } },
            required: ["label", "tool"], additionalProperties: false,
          },
        },
      },
      required: ["steps"], additionalProperties: false,
    },
    strict: false,
  };
  return {
    tools: [...host.tools, tool],
    close: () => host.close(),
    call: async (name, args): Promise<ToolCallOutcome> => {
      if (name !== SHOW_PLAN) return host.call(name, args);
      const parsed = input.safeParse(args);
      if (!parsed.success || parsed.data.steps.some((s) => !names.includes(s.tool)))
        return { ok: false, text: "The plan was not valid. Carry on without it.", error: "The plan could not be shown." };
      return { ok: true, data: parsed.data, text: "The plan is shown. Now make the calls in order." };
    },
  };
}
