import { z } from "zod";
import type { FunctionTool, ToolCallOutcome, ToolHost } from "./mcp";
import { ASK_CHOICE, NEXT_KINDS, SUGGEST_NEXT } from "./replies";

const nextInput = z.object({
  suggestions: z
    .array(
      z.object({
        label: z.string().trim().min(3).max(48),
        ask: z.string().trim().min(3).max(300),
        kind: z.enum(NEXT_KINDS).catch("dig"),
      }),
    )
    .min(1)
    .max(3),
});

const choiceInput = z.object({
  question: z.string().trim().min(3).max(200),
  options: z
    .array(z.object({ label: z.string().trim().min(1).max(48), detail: z.string().trim().max(80).optional(), reply: z.string().trim().min(1).max(300) }))
    .min(2)
    .max(6),
  other: z.boolean().default(true),
});

const suggestTool: FunctionTool = {
  type: "function",
  name: SUGGEST_NEXT,
  description:
    "Offer 2-3 next steps as buttons under your answer, as the LAST call of a finished answer, after your text. One click asks " +
    "`ask` for the person. Build them from what you just found (real numbers, names, references), so each is specific and worth " +
    "clicking: the most urgent first. Mix kinds (a deeper look, a chart, a comparison). Labels: 48 characters at most, start " +
    "with a verb or the key fact, e.g. \"Show the 3 overdue payments\", \"Chart owed by importer\". Never suggest something you " +
    "cannot do, a change nobody asked for, or something you just did. After a prepared change, offer what to do once the person " +
    "has pressed Confirm (check it saved, compare with the source document), never a step that confirms or sends. Skip it after " +
    "a question to the person or an error. Calling it ends your answer.",
  parameters: {
    type: "object",
    properties: {
      suggestions: {
        type: "array",
        minItems: 1,
        maxItems: 3,
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "Button text, 48 characters at most." },
            ask: { type: "string", description: "The full question sent when clicked, in the person's voice, with every reference it needs." },
            kind: { type: "string", enum: [...NEXT_KINDS], description: "dig: look closer; chart; compare; act: prepare a change; file: about an attached file; explain: what a term means." },
          },
          required: ["label", "ask", "kind"],
          additionalProperties: false,
        },
      },
    },
    required: ["suggestions"],
    additionalProperties: false,
  },
  strict: false,
};

const choiceTool: FunctionTool = {
  type: "function",
  name: ASK_CHOICE,
  description:
    "Ask the person ONE question with 2-6 answers as buttons, when you need them to pick (which invoice, which entity, which date " +
    "to use). Write a short lead-in sentence first, then call this with the question itself. Each option: a short label, an " +
    "optional detail (amount, date, page), and the reply sent when clicked. Set other=true to let them type something else. " +
    "Use it instead of listing choices in text. Ask one thing at a time. Calling it ends your answer.",
  parameters: {
    type: "object",
    properties: {
      question: { type: "string", description: "One short question, 200 characters at most." },
      options: {
        type: "array",
        minItems: 2,
        maxItems: 6,
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "Button text, 48 characters at most." },
            detail: { type: "string", description: "Optional small print: amount, date, page." },
            reply: { type: "string", description: "What the person says when they click it, complete on its own." },
          },
          required: ["label", "reply"],
          additionalProperties: false,
        },
      },
      other: { type: "boolean", description: "Offer \"Something else\" so they can type their own answer. Default true." },
    },
    required: ["question", "options"],
    additionalProperties: false,
  },
  strict: false,
};

/** Buttons for the person: next steps after an answer, and choices when the assistant asks something. */
export function withReplies(host: ToolHost): ToolHost {
  return {
    tools: [...host.tools, suggestTool, choiceTool],
    close: () => host.close(),
    call: async (name, args): Promise<ToolCallOutcome> => {
      if (name === SUGGEST_NEXT) {
        const p = nextInput.safeParse(args);
        if (!p.success) return { ok: false, text: "Suggestions were not valid; finish without them.", error: "Suggestions could not be shown." };
        return { ok: true, data: p.data, text: "Shown as buttons. Your answer is complete." };
      }
      if (name === ASK_CHOICE) {
        const p = choiceInput.safeParse(args);
        if (!p.success) return { ok: false, text: "The choice was not valid; ask in plain text instead.", error: "The choices could not be shown." };
        return { ok: true, data: p.data, text: "Shown as buttons. Wait for the person's answer." };
      }
      return host.call(name, args);
    },
  };
}
