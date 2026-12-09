import { z } from "zod";
import { buildChart, ChartError } from "./charts";
import { SHOW_CHART } from "./chart-names";
import type { FunctionTool, ToolCallOutcome, ToolHost } from "./mcp";
import type { ToolEvent } from "./types";

export { SHOW_CHART };
const MAX_EVENTS = 60;

const input = z.object({
  title: z.string().trim().min(1).max(80),
  source: z.string().max(60),
  list: z.string().max(100),
  label_field: z.string().max(60),
  measure: z.enum(["count", "sum", "value"]),
  value_field: z.string().max(60).optional(),
  kind: z.enum(["bar", "line"]).optional(),
});

const tool: FunctionTool = {
  type: "function",
  name: SHOW_CHART,
  description:
    "Draw a chart from a result you ALREADY got in this conversation. You choose the fields; the app reads the numbers. Use it when " +
    "a comparison or trend is easier to see than to read, or the user asks for a chart. Skip it for fewer than 3 values unless the user asked for a chart.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "What the chart shows, in plain words." },
      source: { type: "string", description: "Name of the tool whose latest result holds the data." },
      list: { type: "string", description: 'Path of the list in that result, e.g. "posts" or "users.0.posts".' },
      label_field: { type: "string", description: "Field to group by." },
      measure: { type: "string", enum: ["count", "sum", "value"], description: "count rows, sum a field, or show a field once per label." },
      value_field: { type: "string", description: "Number field. Required for sum and value." },
      kind: { type: "string", enum: ["bar", "line"], description: "line only when the labels are dates." },
    },
    required: ["title", "source", "list", "label_field", "measure"],
    additionalProperties: false,
  },
  strict: false,
};

/** Adds charts to the tools. `earlier` holds results from previous answers in the same chat. */
export function withCharts(host: ToolHost, earlier: readonly ToolEvent[]): ToolHost {
  const seen: Pick<ToolEvent, "name" | "status" | "data">[] = earlier.slice(-MAX_EVENTS);
  return {
    tools: [...host.tools, tool],
    close: () => host.close(),
    call: async (name, args): Promise<ToolCallOutcome> => {
      if (name !== SHOW_CHART) {
        const r = await host.call(name, args);
        if (r.ok) seen.push({ name, status: "done", data: r.data });
        return r;
      }
      const parsed = input.safeParse(args);
      if (!parsed.success) return { ok: false, text: "The chart request was not valid.", error: "The chart could not be drawn." };
      try {
        const spec = buildChart(parsed.data, seen);
        return { ok: true, data: spec, text: JSON.stringify({ shown: true, ...spec }) };
      } catch (err) {
        if (err instanceof ChartError) return { ok: false, text: err.message, error: "The chart could not be drawn from this data." };
        throw err;
      }
    },
  };
}
