# MCP Skeleton — working notes for AI coding assistants

Read by GitHub Copilot, Codex and other agents (`AGENTS.md`) and by Claude Code (imported from `CLAUDE.md`).

npm-workspaces monorepo: a template MCP server for any application's API, plus an optional chat app
(TypeScript, `@modelcontextprotocol/sdk`, zod v4, vitest, Next.js 16). The example server talks to JSONPlaceholder
(users/posts) or a built-in mock. Developers clone this and ask you to connect it to their application's API:
follow **`docs/INTEGRATION_GUIDE.md`** (whole application; `/connect-api` in Claude Code and Copilot runs it) or the
`/new-tool` command (one tool: `.claude/commands/new-tool.md`, `.github/prompts/new-tool.prompt.md`).

## Commands
- `npm run build` — `tsc -b` across workspaces (core before servers). `npm test` — vitest from sources
  (alias in `vitest.config.ts`). `npm run inspect` — MCP Inspector against the built server.
- `npm run start:example:http` — MCP on 127.0.0.1:8001/mcp. Chat: `npm run build:chat && npm run start:chat` (127.0.0.1:3001),
  config in `apps/chat/.env.local`. Next.js 16: the auth gate is `apps/chat/src/proxy.ts` (not middleware).
- Use npm ≥ 11 (`npx npm@11 install`); npm 10.9 crashes with `reading 'edgesOut'`.

## Where things go
| Change | Files |
|---|---|
| Upstream call | `servers/example/src/clients/example/{types,http,mock,traced}.ts` |
| Tool | `servers/example/src/tools/<tool>.ts`, register in `src/server.ts` (+ instructions there) |
| Output shape / privacy | `servers/example/src/schemas/*.ts` (explicit allow-list mappers) |
| Setting | `servers/example/src/config.ts` + `bootstrap.ts` + `.env.example` |
| Auth scheme | `packages/core/src/auth/token-provider.ts` + `tokenProvider()` in `bootstrap.ts` |
| Chat wording, starters, tool labels, custom cards | `apps/chat/src/config/app.ts` |
| Chat colours, fonts, logo | variables at the top of `apps/chat/src/app/globals.css`, `components/BrandMark.tsx` |
| Tool docs | `servers/example/docs/{tool-catalogue,api-mapping,endpoint-guide}.md` |

## Conventions (keep them)
- stdio: **never write to stdout** except via the MCP transport. Logs/audit go to stderr.
- Every tool handler is wrapped in `runTool()` (`packages/core/src/tool-result.ts`): audit, error mapping, trace.
- Throw `ToolError(kind, safeMessage)` for expected failures. Never put upstream bodies or secrets in `safeMessage`.
- Output = `outputSchema` built by an explicit mapper (no object spreads of upstream data). Free text via `safeText()`.
- Tools depend on the client interface, never on `HttpClient`, so mock and HTTP stay swappable. Each client method
  has an endpoint template in `traced.ts`. Spy on mock methods *before* creating the server in tests.
- Tool descriptions say *what*, *when to use* and *what to use instead*. Annotations: `READ_ONLY`, `PREPARE`, `APPLY`
  (`src/tools/types.ts`). No `\p{…}` in input patterns (some model APIs reject the tool list).
- Writes: the assistant may only call `prepare_*` (saves nothing, stores a `PreparedWrite` with its `kind`). Only the
  interface calls `apply_*`, with `WRITE_KEY`, after a person presses Confirm; the chat hides every `apply_*` tool from the
  model. Apply: key check before taking, single use, lock, fingerprint check, send once (never retried), read back.
  Off by default (`API_WRITES`).
- Full access (`API_FULL_ACCESS=on`): `list_api_requests`, `send_api_get`, `prepare_api_request` over the OpenAPI spec at
  `API_SPEC_PATH`; raw answers, no allow-list. Writes and `API_CONFIRM_GETS` need Confirm.
- Never hard-code project values: environment variables, validated in `config.ts`.
- When tools change, update `servers/example/docs/endpoint-guide.md` (the assistant reads it through `search_docs`).

## Document search (RAG)
- `packages/rag`: readers (PDF/DOCX/MD/OpenAPI/XLSX/CSV/EML/MSG), structure-aware chunker, Foundry embeddings (cached
  in SQLite by text hash), Foundry rerank, Qdrant hybrid search (dense + BM25 + exact codes, RRF). Bump `FORMAT` in
  `packages/rag/src/search.ts` after changing a reader or the chunker.
- Chat `RAG_BACKEND=qdrant` uses it; `sqlite` (default) is a simpler index in `apps/chat/src/lib/rag/`.
- Qdrant runs as the binary on loopback with an API key (`deploy/qdrant/config.yaml`). Collections per embedding model:
  `docs__<model>`, `attachments__<model>`. The chat indexes; the MCP server only reads unless `RAG_SYNC=on`.
- Upstream docs live in `servers/*/docs/upstream/` (git-ignored): never commit them.

## Chat app
- Sign-in is on only when `APP_PASSWORD` is set; without it `proxy.ts` serves localhost requests only. Never weaken that.
- Trace: each answer records spans (`apps/chat/src/lib/trace/`) incl. each upstream request from `_meta["mcp/trace"]`
  (the model never sees it). Only allow-listed values reach the browser (`lib/trace/allow.ts`, deny by default);
  endpoints are templates. Details: `apps/chat/src/experience/README.md`.
- Attachments (`apps/chat/src/lib/attachments/`): type + magic-byte checks, size limits, per-conversation; read via the
  chat-only `read_attachment` tool. They go only to the configured model.
- Details: `apps/chat/README.md`.
