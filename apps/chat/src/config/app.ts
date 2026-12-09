/**
 * Everything project-specific about the chat app lives here. To point the chat at your own MCP server,
 * edit this file (and the server's tools); the rest of the app is generic.
 * Safe to import in the browser: no secrets, no server code.
 */
import type { ComponentType } from "react";

export const APP = {
  /** Shown in the header, the login page and the browser tab, and used by the assistant to name itself. */
  name: "Example Assistant",
  /** One line under the name on the login page, and the page description. */
  tagline: "Ask questions about the example users and posts.",
  /** The upstream system the MCP server talks to, in plain words ("Asked Example API for …"). */
  // Keep in step with API_NAME in the MCP server's .env: people see both in one chat.
  apiName: "Example API",
};

/** Time zone the assistant uses for "today" (server side only). */
export const timezone = () => process.env.APP_TIMEZONE || "UTC";

/**
 * Domain rules for the system prompt: how your system identifies records and which tool answers which question.
 * The generic rules (writing style, charts, citations, confirm flow, untrusted tool text) are added by lib/agent.ts.
 */
export const DOMAIN_RULES = `What this assistant is for:
- Answering questions about users and their posts in the example API (JSONPlaceholder).

How records are identified:
- A user = numeric user_id (1-10). A post = numeric post_id (1-100). Every post belongs to one user (user_id).

Which tool to use:
- "Who is user N", company or website of a user → get_user.
- "What did user N write", lists of posts → list_posts (filter by user_id; it pages: pass page to see more).
- The full text of one post → get_post.
- Changing a post's title or body → prepare_post_update (only when the person asks and gives the new text).
- Stay on the topic of these users and posts and politely decline unrelated requests.`;

/** Fixed questions on the welcome screen, in groups. */
export const WELCOME = {
  heading: "What would you like to know?",
  intro: "Ask about a user, their posts, or what the documents say.",
  jobs: [
    { name: "Users", asks: ["Who is user 1 and where do they work?", "Compare the companies of users 1, 2 and 3"] },
    { name: "Posts", asks: ["List the posts of user 2", "Chart how many posts each of users 1 to 3 wrote"] },
    { name: "Changes", asks: ["Change the title of post 1 to \"Hello world\""] },
    { name: "Documents", asks: ["What does the documentation say about posts?"] },
  ],
  /** Label of the "attach a file" chip. */
  attach: "Check a document against the API",
};

/** What a tool does, while running and when done ("Fetching user" / "Fetched user"). Unknown tools get "Running <name>". */
export const TOOL_LABELS: Record<string, [running: string, done: string]> = {
  get_user: ["Fetching user", "Fetched user"],
  list_posts: ["Listing posts", "Listed posts"],
  get_post: ["Fetching post", "Fetched post"],
  prepare_post_update: ["Preparing a change to post", "Prepared a change to post"],
  list_api_requests: ["Looking up API requests", "Looked up API requests"],
  send_api_get: ["Reading from the API", "Read from the API"],
  prepare_api_request: ["Preparing a request", "Prepared a request"],
  search_docs: ["Searching the documents for", "Searched the documents for"],
  show_chart: ["Drawing a chart", "Drew a chart"],
};

/** What a tool did, in plain words, for the trace ("how this answer was made"). */
export const TOOL_WORDS: Record<string, string> = {
  get_user: "Looked up a user",
  list_posts: "Listed posts",
  get_post: "Looked up a post",
  prepare_post_update: "Prepared a change to a post",
  list_api_requests: "Looked for the right API request",
  send_api_get: "Read a record from the API",
  prepare_api_request: "Prepared a request to the API",
  search_docs: "Searched the documents",
  read_attachment: "Read an attached file",
  show_chart: "Drew a chart",
  show_plan: "Made a plan",
};

/** Which part of the API an endpoint template reads, in plain words. First match wins. */
export const ENDPOINT_WORDS: [RegExp, string][] = [
  [/^\/users\/\{[^}]+\}$/, "the user"],
  [/^\/posts\/\{[^}]+\}$/, "the post"],
  [/^\/posts$/, "the list of posts"],
];

/** Argument names whose values may appear in the trace (deny by default). Ids the cards already show are fine. */
export const TRACE_SHOWN_ARGS = ["user_id", "post_id", "page", "page_size"];

/**
 * Optional custom cards for a tool's result, keyed by tool name. Without one, the result is drawn by the
 * generic card (fields, tables, folded details). Example:
 *   import UserCard from "@/components/cards/UserCard";
 *   export const CARDS: Record<string, ResultCard> = { get_user: UserCard };
 */
export type ResultCard = ComponentType<{ data: Record<string, unknown>; onAsk?: (q: string) => void }>;
export const CARDS: Record<string, ResultCard> = {};
