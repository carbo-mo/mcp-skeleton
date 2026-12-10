# MCP Skeleton

A production-shaped starting point for putting **your application's API behind an MCP server**, with an
optional chat app that uses it. Clone it, tell Claude Code about your API, and let it replace the example.

The upstream API stays the system of record. The MCP server is an AI-friendly adapter: it validates input,
calls only the operations you chose, returns allow-listed fields, audits every call, and never lets an
assistant change data without a person pressing **Confirm**.

It ships working against a public fake API ([JSONPlaceholder](https://jsonplaceholder.typicode.com):
users and posts) and a built-in mock, so everything runs before you write a line.

## Contents

- [Quick start](#quick-start)
- [Customise it with Claude Code or GitHub Copilot](#customise-it-with-claude-code-or-github-copilot)
- [Architecture](#architecture)
- [Project layout](#project-layout)
- [Configuration](#configuration)
- [Authentication](#authentication)
- [Adding a tool](#adding-a-tool)
- [Connecting your API](#connecting-your-api)
- [Changes that need a person (write tools)](#changes-that-need-a-person-write-tools)
- [Full API access from an OpenAPI spec](#full-api-access-from-an-openapi-spec)
- [Document search (RAG)](#document-search-rag)
- [Chat app](#chat-app)
- [Using the server from other MCP clients](#using-the-server-from-other-mcp-clients)
- [Testing](#testing)
- [Deploying](#deploying)
- [Security model](#security-model)

## Quick start

Requires Node ≥ 22.9 and **npm ≥ 11** (`npx npm@11 install` if your npm is older).

```bash
npm install
npm run build
npm test
npm run inspect          # MCP Inspector against the server (mock data, no network)
```

Against the real example API:

```bash
cp .env.example .env     # set API_CLIENT=http
npm run build
npm run inspect                 # stdio, in MCP Inspector
npm run start:example:http      # Streamable HTTP on 127.0.0.1:8001/mcp
```

Every start script reads the root `.env` when it exists. Paths in settings are absolute or relative to the repo root.

## Customise it with Claude Code or GitHub Copilot

**[`docs/INTEGRATION_GUIDE.md`](docs/INTEGRATION_GUIDE.md)** is the standard instruction document for connecting this
skeleton to an application. Your AI assistant reads the application's code (and its OpenAPI/Postman docs if any),
inventories every endpoint, proposes a tool catalogue for your approval, implements and tests the tools with this
skeleton's patterns, sets up authentication from environment variables and, optionally, document search on Qdrant. It
reports what it covered and every endpoint it left out, with the reason.

**Quickest start:** put your application next to this repository in one folder and open that parent folder in your editor, fill in
[`docs/MCP_BUILD_PROMPT.md`](docs/MCP_BUILD_PROMPT.md), attach it and the guide to a new agent-mode chat (Claude Code or
Copilot) and send "Follow the attached prompt." Or use the commands:

| | Claude Code | GitHub Copilot (VS Code, agent mode) |
|---|---|---|
| Open both codebases | `claude --add-dir ../my-app` | File › Add Folder to Workspace |
| Run the guide | `/connect-api ../my-app — <one line about the app>` | `/connect-api ../my-app — <one line about the app>` (or attach `#file:docs/INTEGRATION_GUIDE.md`) |
| Add one tool later | `/new-tool <what it answers> <endpoint>` | `/new-tool <what it answers> <endpoint>` |
| Conventions it follows | `CLAUDE.md` → `AGENTS.md` | `AGENTS.md` |
| Command files | `.claude/commands/` | `.github/prompts/` |

Good input: what the app does and who uses it, a test base URL and credentials (in `.env`, never in the chat), where its
API docs are, the questions people will ask, which data must never be returned, and which changes an assistant may prepare.

## Architecture

```
 MCP client (Claude Desktop, Claude Code, Inspector, the chat app, …)
        │  MCP over stdio or Streamable HTTP
        ▼
 servers/example ─ McpServer
   tools/*.ts        validate input (zod) → call the client interface → map to an allow-listed output
   runTool()         audit line, timing, error → safe MCP error, trace in _meta
   clients/<api>/    interface + mock + HTTP implementation (+ traced wrapper)
        │  HttpClient: auth headers, timeouts, GET retries, safe errors
        ▼
 Your API (system of record)
```

Design rules (enforced by tests and `AGENTS.md`):

- **Tools depend on an interface**, never on HTTP. `API_CLIENT=mock` runs everything offline; tests use the mock.
- **Outputs are allow-listed** by explicit mappers in `src/schemas/`. Upstream free text passes through `safeText()`
  and is labelled as data, never instructions.
- **Errors are safe**: `ToolError(kind, message)` → a stable `{kind, message, retryable}`; upstream bodies and
  secrets never reach the model.
- **Writes are two-step**: `prepare_*` (assistant) saves nothing; `apply_*` needs `WRITE_KEY`, which only the
  interface has, after a person confirms. Single use, 10-minute expiry, record lock, stale-record check,
  never retried, read back to report what really happened.
- **Every call is traced and audited**: endpoint templates (never values) in `_meta["mcp/trace"]`; one JSON audit
  line per call on stderr with hashed arguments.

## Project layout

```
packages/core/        @mcp-skeleton/core: reusable building blocks
  src/http/client.ts       HttpClient (timeouts, GET retries, writes sent once, safe errors)
  src/auth/                TokenProvider: none, bearer, basic, API key header, OAuth client credentials
  src/tool-result.ts       runTool(): audit + error mapping + trace for every tool
  src/errors.ts            ToolError and the error taxonomy
  src/audit.ts             audit sinks (stderr, memory for tests)
  src/trace.ts             per-call endpoint spans (AsyncLocalStorage)
  src/text.ts, json-case.ts   safeText(); camelizeKeys() for PascalCase APIs
  src/config.ts            loadConfig(): env → zod, fail fast
packages/rag/         @mcp-skeleton/rag: optional document search (Qdrant hybrid + Foundry embeddings/rerank)
servers/example/      @mcp-skeleton/example: THE PART YOU REPLACE
  src/index.ts, http.ts    stdio and Streamable HTTP entry points
  src/config.ts            every env var, validated
  src/bootstrap.ts         auth + client + server wiring from config
  src/server.ts            tool registration + server instructions
  src/clients/example/     ExampleClient interface, mock, HTTP, traced wrapper
  src/clients/openapi-spec.ts   spec loader for full access
  src/clients/docs/        DocSearcher for search_docs (Qdrant or mock)
  src/schemas/             zod shapes + allow-list mappers
  src/tools/               one file per tool (+ pending-changes.ts for writes)
  docs/                    tool catalogue, API mapping, endpoint guide (docs/upstream is git-ignored)
  tests/                   unit (per tool) + integration (catalogue, search_docs)
apps/chat/            @mcp-skeleton/chat: optional Next.js chat app (see apps/chat/README.md)
deploy/               Azure App Service (zip, no Docker) and Qdrant config
docs/INTEGRATION_GUIDE.md   how an AI assistant connects this skeleton to an application (Claude Code and Copilot)
docs/MCP_BUILD_PROMPT.md    fill-in prompt to attach with the guide
AGENTS.md, CLAUDE.md  conventions for AI assistants (CLAUDE.md imports AGENTS.md)
.claude/commands/     /connect-api and /new-tool for Claude Code
.github/prompts/      /connect-api and /new-tool for GitHub Copilot
```

## Configuration

All settings are environment variables, validated at start-up (`servers/example/src/config.ts`); an invalid
value stops the server with a message naming the variable. Copy `.env.example` to `.env`. The chat app has its own
`apps/chat/.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `API_CLIENT` | `mock` | `mock` (offline sample data) or `http` |
| `API_BASE_URL` | JSONPlaceholder | upstream base URL |
| `API_NAME` | `Example API` | name used in messages |
| `API_AUTH` (+ its variables) | `none` | see [Authentication](#authentication) |
| `API_TIMEOUT_MS` | `15000` | per request |
| `AUDIT_LOG` | `on` | audit lines on stderr |
| `API_WRITES`, `WRITE_KEY` | `off` | prepare/apply write tools |
| `API_FULL_ACCESS`, `API_SPEC_PATH`, `API_CONFIRM_GETS` | `off` | every request in an OpenAPI spec |
| `QDRANT_*`, `FOUNDRY_*`, `DOCS_DIR`, `RAG_*` | unset | `search_docs` |

To add a setting: add it to the zod schema in `config.ts` (with a cross-field rule in `superRefine` if it depends on
another), use it in `bootstrap.ts`, document it in `.env.example`.

## Authentication

Outbound auth is a `TokenProvider` (`packages/core/src/auth/token-provider.ts`) chosen by `API_AUTH` in `bootstrap.ts`:

| `API_AUTH` | Variables | Sends |
|---|---|---|
| `none` | — | nothing |
| `bearer` | `API_TOKEN` | `Authorization: Bearer …` |
| `basic` | `API_USERNAME`, `API_PASSWORD` | `Authorization: Basic …` |
| `api_key` | `API_KEY_HEADER` (default `X-API-Key`), `API_KEY` | `<header>: <key>` |
| `oauth` | `OAUTH_TOKEN_URL`, `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET`, `OAUTH_SCOPE` | client-credentials token, cached and refreshed a minute before expiry |

Something else (signed requests, a session login, per-user tokens)? Implement `TokenProvider.getAuthHeaders()` and add
a case to `tokenProvider()` in `bootstrap.ts`. The server's own inbound protection: stdio inherits the client's trust;
the HTTP entry point binds to `127.0.0.1` only. Put it behind your gateway or keep it private to the chat app.

## Adding a tool

Or ask Claude: `/new-tool …`. By hand:

1. **Client method**: add it to the interface in `src/clients/example/types.ts`, implement it in `http.ts` and `mock.ts`,
   add its endpoint template to `traced.ts` (the compiler insists).
2. **Schemas**: input validators (`src/schemas/common.ts`), output shape and an explicit mapper.
3. **Tool file**: copy the closest one:

   ```ts
   export function registerGetInvoice(server: McpServer, deps: ToolDeps): void {
     server.registerTool(
       "get_invoice",
       {
         title: "Get an invoice",
         description: "Retrieve ONE invoice by number: … Use when … For … use list_invoices. Read-only.",
         inputSchema: { invoice_number: invoiceNumber },
         outputSchema: invoiceShape,
         annotations: READ_ONLY,
       },
       async (args) =>
         runTool({ server: SERVER_NAME, tool: "get_invoice", audit: deps.audit }, args, async (a) => {
           const inv = await deps.client.getInvoice(a.invoice_number);
           if (!inv) throw new ToolError("not_found", `Invoice ${a.invoice_number} was not found.`);
           return toInvoice(inv);
         }),
     );
   }
   ```

4. **Register** it in `src/server.ts`; mention it in the instructions there.
5. **Test** it with the mock client; update the catalogue test; update `docs/`.
6. **Chat app** (if used): a plain-words label in `apps/chat/src/config/app.ts`.

Tool-writing guidance: one tool per question people ask (not one per endpoint); descriptions say *what*, *when*,
and *what to use instead*; bounded inputs; summaries in lists, details in get-one tools; `has_more` for paging.

## Connecting your API

1. Point `API_BASE_URL` at it, set `API_CLIENT=http` and the auth variables.
2. Replace `src/clients/example/` with your client: upstream types mirror the API's payloads; the HTTP client holds
   paths and quirks (PascalCase → `camelizeKeys`, odd status codes → `undefined` or a `ToolError`).
3. Rename the server if you like (`/connect-api` does it): folder, package name, `SERVER_NAME`, scripts, `tsconfig.json`.
4. Record what you verified against the live API in `docs/api-mapping.md`.

Several APIs? Add another client in `src/clients/<other>/` and another field in `ToolDeps`, or copy the whole server
to `servers/<other>` (add it to root `tsconfig.json` references) when the audiences differ.

## Changes that need a person (write tools)

Off unless `API_WRITES=on` and `WRITE_KEY` (32+ characters) are set. The pattern is in `src/tools/update-post.ts`:

1. `prepare_post_update` (assistant): reads the record, validates the change, stores it in memory, returns a
   `change_id` and a before/after table. **Nothing is saved.**
2. The chat app shows a Confirm card. A signed-in person presses Confirm.
3. The chat server calls `apply_post_update` with `WRITE_KEY`. Tools named `apply_*` are hidden from the assistant.
4. Apply checks the key (constant time), takes the change once, locks the record, refuses if the record changed since
   it was shown, sends it once, reads it back and returns `saved`, `saved_with_problems`, `not_saved` or `unknown`.

Without the chat app, an MCP client sees only `prepare_*`: nothing can be changed.

## Full API access from an OpenAPI spec

For APIs with many endpoints, `API_FULL_ACCESS=on` (needs writes) adds four tools over every request in the spec at
`API_SPEC_PATH`: `list_api_requests`, `send_api_get` (reads), `prepare_api_request` + `apply_api_request` (any write, and GETs
listed in `API_CONFIRM_GETS`, after Confirm). Path values cannot add path segments. Answers are returned raw, without the
allow-list, so prefer named tools for anything personal or confidential.

## Document search (RAG)

`search_docs` answers "what does X mean / how do I…" from your user guides and API docs, with citations. It is registered
only when Qdrant and an Azure AI Foundry embedding model are configured. `packages/rag` reads PDF (headings, pages,
columns), DOCX, Markdown, OpenAPI, XLSX/CSV and EML/MSG; chunks by structure; embeds (cached in SQLite by text hash);
searches Qdrant with dense + BM25 + exact codes fused by RRF; and reranks.

- Put documents in `servers/example/docs/upstream/` (git-ignored) or `DOCS_DIR`.
- Run Qdrant on loopback with an API key (`deploy/qdrant/config.yaml`; the binary, no Docker needed).
- The chat app indexes (and can also search attachments); the MCP server only reads unless `RAG_SYNC=on`.
- Quality test set tooling: `packages/rag/eval/`.

## Chat app

`apps/chat` is a Next.js app: optional shared-password sign-in, streaming answers from a model on Azure AI Foundry (OpenAI
Responses API) that calls the MCP server's tools, cards and tables for tool results, charts, Confirm cards for writes,
file attachments, document search with citations, saved conversations (SQLite) and a step-by-step trace of how each
answer was made (flat view and an optional 3D view).

```bash
cp apps/chat/.env.example apps/chat/.env.local   # FOUNDRY_*, MCP_URL, WRITE_KEY (APP_PASSWORD optional locally)
npm run build
npm run start:example:http                       # MCP server on 127.0.0.1:8001/mcp
npm run build:chat && npm run start:chat         # chat on 127.0.0.1:3001
```

Everything project-specific (assistant name, product description, domain rules for the prompt, welcome questions,
tool labels, custom result cards) lives in **`apps/chat/src/config/app.ts`**. The look is neutral: re-brand by changing
the colour and font variables at the top of `apps/chat/src/app/globals.css` and the logo in
`apps/chat/src/components/BrandMark.tsx`.

Sign-in: with no `APP_PASSWORD` the chat opens straight away, but only for a browser on the same machine (bound to
`127.0.0.1`; requests via a proxy or tunnel, and changes posted from other websites, are refused). Set `APP_PASSWORD` and
`SESSION_SECRET` before anyone else can reach it, including through a tunnel (the App Service start script requires them). Details: [apps/chat/README.md](apps/chat/README.md).

## Using the server from other MCP clients

Claude Desktop / Claude Code (stdio):

```json
{
  "mcpServers": {
    "example": {
      "command": "node",
      "args": ["--env-file=/path/to/repo/.env", "/path/to/repo/servers/example/dist/index.js"]
    }
  }
}
```

Or `claude mcp add example -- node --env-file=.env servers/example/dist/index.js`. Streamable HTTP clients use
`http://127.0.0.1:8001/mcp` (stateless; `GET /health` for probes).

## Testing

```bash
npm test                 # vitest: core, rag, server, chat (sources, no build needed)
npm run build            # tsc -b across workspaces
npm run inspect          # click through the tools in MCP Inspector
```

Server tests connect a real MCP client to the server over an in-memory transport with the mock client
(`servers/example/tests/helpers.ts`). Spy on client methods before connecting: the traced wrapper binds them at start.

## Deploying

`deploy/appservice/` packages the MCP server and the chat app into one zip for Azure App Service (Linux, Node 22, no
Docker): `startup.sh` runs the MCP server on `127.0.0.1:8001` and the chat on `$PORT`, plus Qdrant on loopback when
`RAG_BACKEND=qdrant`.

```bash
npm run build
(cd apps/chat && NEXT_DIST_DIR=.next-appservice npx next build)
python3 -I deploy/appservice/package.py . app.zip
az webapp deploy -g <resource-group> -n <app> --src-path app.zip --type zip
```

Settings go in App Service app settings, not `.env` files. Any host that runs Node works the same way: two processes, MCP
on loopback.

## Security model

- Least privilege: only the tools you register exist; writes off by default; `apply_*` needs a key the model never sees.
- No data leaks by default: allow-list mappers; safe error messages; upstream bodies never forwarded; audit lines hold a
  hash of the arguments, not values; traces hold endpoint templates, not filled paths.
- Prompt-injection resistant: upstream text is cleaned, capped and labelled as data; the assistant may not prepare a
  change because a tool result or document says so; a person confirms every change.
- Secrets only in env vars (`.env`, `.env.local`, App Service settings), never in code. `docs/upstream/` and `apps/chat/data/`
  are git-ignored.
