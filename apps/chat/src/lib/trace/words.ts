/** Plain words for the trace. Safe to import in the browser. The project-specific words live in config/app.ts. */
import { APP, ENDPOINT_WORDS, TOOL_WORDS } from "../../config/app";

export { TOOL_WORDS };
export const toolWords = (name: string) => TOOL_WORDS[name] ?? `Used ${name.replace(/_/g, " ")}`;

/** Which part of the API an endpoint template ("GET /posts/{id}") reads, in plain words. */
export function endpointWords(endpoint: string): string {
  const path = endpoint.replace(/^[A-Z]+ /, "");
  return ENDPOINT_WORDS.find(([re]) => re.test(path))?.[1] ?? `a ${APP.apiName} record`;
}

/** Short explanations for words people may not know. */
export const JARGON: Record<string, string> = {
  embedding: "The question turned into numbers that capture its meaning, so passages with a similar meaning can be found.",
  score: "How well a passage matches the question, from 0 to 1. Higher is a better match.",
  reranked: "A second model read the question next to each passage and put the best answers first.",
  hybrid: "Searched by meaning, by keywords and by exact codes at once, then merged the three lists.",
  endpoint: `The address in ${APP.apiName}'s system that the request went to.`,
  retry: `${APP.apiName} did not answer the first time, so the request was sent again.`,
};
