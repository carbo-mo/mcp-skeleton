import OpenAI from "openai";
import type { LlmEvent, LlmStream } from "./agent";
import { hydrateAttachments, type LoadAttachment } from "./attachments/hydrate";
import type { ServerEnv } from "./env";

let client: OpenAI | undefined;

/** A model-side failure reported inside the stream (no upstream body is kept). */
export class LlmStreamError extends Error {
  constructor(public readonly code: string | null) {
    super(`model stream failed${code ? `: ${code}` : ""}`);
  }
}

/**
 * OpenAI models deployed in Azure AI Foundry, via the v1 Responses API.
 * `store: false` keeps conversation data out of Azure; we send the history ourselves each turn.
 */
export function foundryLlm(env: ServerEnv, loadAttachment?: LoadAttachment): LlmStream {
  client ??= new OpenAI({ baseURL: env.FOUNDRY_BASE_URL, apiKey: env.FOUNDRY_API_KEY, maxRetries: 2, timeout: 300_000 });
  const c = client;
  return async function* ({ instructions, messages, tools, signal }): AsyncGenerator<LlmEvent> {
    const stream = await c.responses.create(
      { model: env.FOUNDRY_MODEL, instructions, input: loadAttachment ? hydrateAttachments(messages, loadAttachment) : messages, tools, stream: true, store: false },
      { signal },
    );
    for await (const ev of stream) {
      switch (ev.type) {
        case "response.output_text.delta":
          yield { type: "text", delta: ev.delta };
          break;
        case "response.output_item.done":
          if (ev.item.type === "function_call") {
            yield { type: "tool_call", id: ev.item.call_id, name: ev.item.name, args: ev.item.arguments };
          }
          break;
        case "response.completed": {
          const u = ev.response.usage;
          if (u) yield { type: "usage", input: u.input_tokens, output: u.output_tokens };
          break;
        }
        case "response.failed":
          throw new LlmStreamError(ev.response.error?.code ?? null);
        case "error":
          throw new LlmStreamError(ev.code);
        default:
          break;
      }
    }
  };
}

/** Map a model/API failure to a message that's safe and useful to show (no upstream bodies or keys). */
export function describeLlmError(err: unknown): string | undefined {
  if (err instanceof LlmStreamError) return "The AI model stopped before finishing its answer. Please try again.";
  if (!(err instanceof OpenAI.APIError)) return undefined;
  switch (err.status) {
    case 401:
    case 403:
      return "The AI model rejected our credentials. Check FOUNDRY_API_KEY.";
    case 404:
      return "The AI model wasn't found. Check FOUNDRY_BASE_URL and the FOUNDRY_MODEL deployment name.";
    case 429:
      return "The AI model is rate-limited right now. Please try again in a moment.";
    case 400:
      return "The AI model rejected the request (it may have been blocked by a content filter).";
    default:
      return `The AI model request failed${err.status ? ` (HTTP ${err.status})` : ""}. Please try again.`;
  }
}
