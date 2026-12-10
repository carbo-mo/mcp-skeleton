# MCP Integration Guide

**Audience:** the AI coding assistant (Claude Code or GitHub Copilot in agent mode) that turns this MCP skeleton into an
MCP server for one application. Developers: read [How to use this guide](#how-to-use-this-guide), then hand the rest to
your assistant.

**Goal:** every relevant API endpoint of the application is reachable by an AI assistant through a well-designed MCP
tool, built with the skeleton's patterns, with authentication and configuration from environment variables, tested, and
documented. Every endpoint that is *not* exposed is listed with the reason.

---

## How to use this guide

You need: this skeleton (cloned), the application's source code, and ideally a running dev or test instance of the
application with a test account. Put real credentials in `.env` files, never in the chat.

### Easiest: attach the build prompt

Fill in `docs/MCP_BUILD_PROMPT.md` (a few lines about your application), then start a chat in agent mode in Claude Code or
GitHub Copilot, attach that file and this guide, and send "Follow the attached prompt." It works with the skeleton and
your application side by side in one folder. The commands below are the alternative.

### Claude Code

```bash
cd mcp-skeleton
claude --add-dir ../my-app          # or, inside a session: /add-dir ../my-app
```

Then run:

```
/connect-api ../my-app — <one line about the app; where its API docs are, if any; test base URL>
```

(`/connect-api` loads this guide. You can also say: "Follow docs/INTEGRATION_GUIDE.md for the application in ../my-app.")

### GitHub Copilot (VS Code, agent mode)

1. Open the skeleton, then **File › Add Folder to Workspace…** and add the application folder (save the workspace if you
   like). Both folders must be in the workspace so the agent can read the application.
2. Open Copilot Chat, choose **Agent**, and run the prompt file: `/connect-api ../my-app — <one line about the app>`.
   If prompt files are not available in your Copilot setup, attach this guide instead:
   `#file:docs/INTEGRATION_GUIDE.md Follow this guide for the application in ../my-app.`
3. Copilot reads `AGENTS.md` (the skeleton's conventions) automatically (VS Code setting `chat.useAgentsMdFile`, on by
   default). If the application has its own `AGENTS.md`, the skeleton's rules apply to files in the skeleton. If
   `#file:` cannot find the guide in a multi-folder workspace, prefix the folder name (`#file:mcp-skeleton/docs/…`).

### What the assistant will ask you for

A test base URL and credentials (into `.env`), approval of the endpoint inventory and the tool catalogue (two stop
points), which changes an assistant may prepare, which data must never be returned, and whether to set up document search.

---

## Rules for the assistant (read first, follow throughout)

1. **Evidence, not assumptions.** Every endpoint, parameter, field and auth rule you use must come from the application's
   code or its machine-readable docs. Cite the file and line for each one in the inventory. If you cannot find it, say so.
2. **Find everything.** Do not stop at the obvious route files. Use the [discovery checklist](#24-hidden-endpoints-checklist).
3. **Do not change the application.** The MCP server is a *client* of the application's existing HTTP API: it never imports
   application code, never touches its database, and never duplicates its business logic. If an endpoint is missing or
   broken, report it; change application code only if the developer explicitly asks.
4. **Follow the skeleton.** Read `AGENTS.md` and `README.md` first and copy the patterns in `servers/example/`. Do not
   introduce new libraries, layers or patterns the skeleton does not use; keep its SDK version.
5. **Nothing sensitive in code.** URLs, credentials, tenant ids, scopes and keys come from environment variables, validated in
   `config.ts` and documented in `.env.example`.
6. **Changes need a person.** Any operation that creates, changes, deletes, sends, pays, approves or otherwise has an effect
   is a `prepare_*` / `apply_*` pair (Confirm by a person). Never expose it as a direct tool.
7. **No silent omissions.** Every endpoint ends up in the coverage table with a disposition and, if excluded, a reason.
8. **Stop at the two checkpoints** (end of Phase 2 and end of Phase 3) and wait for the developer's approval.
9. **Prove it works.** Run `npm test` and `npm run build`; call each tool against the real application when a test
   instance is available. Report what you ran and the results, including failures.

---

## Phase 1 — Understand the skeleton (10 minutes)

Read, in this order: `AGENTS.md`, `README.md`, `servers/example/src/server.ts`, `src/tools/get-user.ts`,
`src/tools/list-posts.ts`, `src/tools/update-post.ts`, `src/clients/example/*.ts`, `src/schemas/*.ts`, `src/config.ts`,
`src/bootstrap.ts`, `tests/helpers.ts` and one unit test. Run `npx npm@11 install && npm test` once to see the baseline pass.

You should now know: tools depend on a client interface (mock + HTTP + traced wrapper); outputs come from explicit
allow-list mappers; `runTool()` wraps every handler; `ToolError(kind, message)` for expected failures; writes are
prepare → Confirm → apply.

---

## Phase 2 — Analyse the application and inventory every endpoint

### 2.0 Name the server first

Agree a short name for the server with the developer (for example the application's name in kebab-case). If it is not
`example`, do Phase 4 step 1 (the rename) now, before writing any file, so that `servers/<name>/` only ever comes from
`git mv`. Every `servers/<name>/` path below refers to that folder.

### 2.1 Identify the stack and the API surface

Read the build files (`package.json`, `*.csproj`, `pom.xml`, `build.gradle`, `requirements.txt`, `pyproject.toml`, `go.mod`,
`composer.json`, `Gemfile`) and the entry point. Note the framework, its version, the base path and API versioning scheme,
and whether the API is REST, GraphQL, RPC-style or mixed.

### 2.2 Find the routes (where each framework keeps them)

| Stack | Where endpoints are declared |
|---|---|
| ASP.NET Core | `[ApiController]` classes, `[Route]`/`[Http*]` attributes (including on base controllers and areas), minimal APIs (`app.Map*`, `MapGroup`), `Program.cs`/`Startup.cs` route conventions |
| Spring | `@RestController`, `@RequestMapping`/`@*Mapping` (class + method level), `RouterFunction` beans |
| Express / Fastify / Koa | `app.get/post/…`, `Router()` instances and where they are mounted (`app.use('/prefix', router)`), plugin registration with prefixes |
| NestJS | `@Controller('prefix')` + `@Get/@Post/…`, global prefix in `main.ts`, versioning, modules imported in `AppModule` |
| Next.js | `app/**/route.ts` (exported `GET/POST/…`), `pages/api/**`, server actions (not HTTP APIs: list them separately) |
| Django / DRF | `urls.py` (`path`, `include`, routers registering ViewSets: list, retrieve, create, update, partial_update, destroy, `@action`) |
| Flask / FastAPI | `@app.route`, Blueprints and their `url_prefix`, `APIRouter` with `prefix` included via `include_router` |
| Rails | `config/routes.rb` (`resources`, nested resources, `member`/`collection` routes, namespaces); run `rails routes` if possible |
| Laravel | `routes/api.php`, `Route::apiResource`, route groups with prefixes and middleware; `php artisan route:list` |
| Go | `http.HandleFunc`, `mux.Handle`, gin/echo/chi/fiber groups and their prefixes |
| GraphQL | the schema (`*.graphql`, code-first types): every Query and Mutation is an "endpoint" |

Prefer the framework's own route listing (`rails routes`, `php artisan route:list`, Spring actuator mappings, a generated
OpenAPI document) when you can run it; it resolves prefixes and conventions for you. Cross-check it with the code.

### 2.3 Use the API documentation as a second source

Look for OpenAPI/Swagger (`openapi.json|yaml`, `swagger.json`, Swashbuckle/NSwag/springdoc/drf-spectacular config, `/swagger`,
`/api-docs`), Postman/Insomnia/Bruno collections, `.http` files, API tests and client SDKs. Then compare three ways and record
each difference: in code and docs; **in code only** (undocumented, often still in use); **in docs only** (removed, renamed or
not implemented, so verify before exposing). The code wins when they disagree; note the disagreement.

### 2.4 Hidden endpoints checklist

Check each and record what you found (or "none"):

- [ ] Routes mounted with prefixes from config, environment, modules, areas or plugins
- [ ] Versioned duplicates (`/v1`, `/v2`, header or media-type versioning): which version is current?
- [ ] Base-controller / inherited routes, generic CRUD controllers, convention-based routing
- [ ] Nested and member/collection routes (`/orders/{id}/items`, `/orders/{id}/cancel`)
- [ ] Bulk, import/export, search, report and statistics endpoints
- [ ] File upload/download and streaming endpoints
- [ ] Admin, back-office, internal and feature-flagged routes
- [ ] Webhooks and callbacks the app *receives* (usually excluded, but list them)
- [ ] WebSockets, SignalR, SSE, gRPC (list separately; not plain request/response)
- [ ] Health, metrics, auth/token and session endpoints (infrastructure, usually excluded)
- [ ] Endpoints defined by libraries (identity, auth, payments, CMS) that the app enables

### 2.5 Understand each endpoint

For each endpoint, read the handler and follow it into services and repositories until you can state:

- **Purpose** in one sentence of business language, and who would use it.
- **Inputs:** path, query, header and body parameters; types, formats, required/optional, defaults, allowed values,
  limits; the validation rules actually applied (attributes, DTO validators, schemas, guards).
- **Output:** the response shape for success, status codes, pagination style (page/size, offset/limit, cursor, headers
  like `X-Total-Count` or `Link`), and the error format (ProblemDetails, `{error}`, plain text).
- **Auth:** required scheme and the roles/policies/scopes checked (middleware, `[Authorize(Policy=…)]`, guards, decorators).
- **Effects:** read-only, or creates/changes/deletes data, sends messages, charges money, starts jobs, changes state in
  other systems. Is it idempotent? Does a GET have side effects (marks as read, consumes a queue item, generates a number)?
- **Sensitivity:** personal data, secrets, financial data, internal notes in the response.
- **Quirks:** casing of JSON keys, dates/time zones, enums as numbers, soft deletes, required headers, rate limits.

### 2.6 Authentication analysis (part of the inventory)

Find how the API authenticates callers (middleware order, auth handlers, guards, `[Authorize]`, security schemes in the
OpenAPI). Record the scheme and how a *service* (the MCP server) can obtain credentials:

| Application uses | MCP server setting (`API_AUTH`) |
|---|---|
| Static bearer token / personal access token | `bearer` + `API_TOKEN` |
| HTTP Basic | `basic` + `API_USERNAME`, `API_PASSWORD` |
| API key in a header (`X-API-Key`, `Ocp-Apim-Subscription-Key`, …) | `api_key` + `API_KEY_HEADER`, `API_KEY` |
| OAuth 2 / OpenID Connect (Entra ID, Auth0, Keycloak, Cognito) | `oauth` (client credentials) + `OAUTH_TOKEN_URL`, `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET`, `OAUTH_SCOPE` |
| No auth (internal network) | `none` (say so explicitly in the report) |
| Cookie session / login form, signed requests, mTLS, per-user delegation | needs a custom `TokenProvider` (Phase 5.2) or an app-side service account: propose options, do not guess |

Note which roles the MCP server's identity needs, and that the MCP server acts as **one** identity (per-user permissions
are not enforced by the skeleton out of the box: flag this if the application relies on them).

### 2.7 Deliverable and checkpoint 1

Write `servers/<name>/docs/endpoint-inventory.md` with one row per endpoint:

| # | Method | Path | Purpose | Inputs | Output / paging | Auth / roles | Effect | Sensitive data | Source (file:line) | Docs status |
|---|---|---|---|---|---|---|---|---|---|---|

Plus the auth summary (2.6), the hidden-endpoints checklist results and the code-vs-docs differences.
**Stop. Ask the developer to confirm the inventory is complete and correct before designing tools.**

---

## Phase 3 — Design the tool catalogue

### 3.1 Principles

- **Tools answer tasks, not tables.** Design for the questions and jobs people will bring. A tool may combine endpoints
  (fetch a record and its lines). Avoid one tool per endpoint when a combined read is what people need; avoid giant
  catch-all tools.
- **Comprehensive coverage still matters.** When unsure whether something is useful, cover it: either with a named tool or
  through full API access (3.4). Never leave it out silently.
- **Reads:** `get_<thing>` (one record by its identifier), `list_<things>` / `search_<things>` (paged summaries with
  filters), `get_<thing>_<aspect>` for sub-resources.
- **Changes:** `prepare_<verb>_<thing>` + `apply_<verb>_<thing>` (e.g. `prepare_create_invoice`, `prepare_cancel_order`; the example's `prepare_post_update` predates this rule). The `apply_` name must be `prepare_` → `apply_` of its pair: the chat app relies on it.
- **GETs with side effects** are treated as changes (prepare/apply, or `API_CONFIRM_GETS` under full access).
- **Names:** snake_case, verb first, specific, unique within the server, ≤ 64 characters. MCP clients prefix tools with
  the server name, so do not repeat the application name in every tool.

### 3.2 Each tool's contract

- **Title** and **description:** what it returns; when to use it; which sibling tool to use instead; that it is read-only
  or saves nothing. Mention identifier formats. Example: *"Retrieve ONE invoice by number: status, customer, lines and
  totals. Use when the person names an invoice. To find invoice numbers use list_invoices. Read-only."*
- **Input schema** (zod): every field `.describe()`d with an example; bounded (`min`/`max`, regex for identifiers, enums for
  fixed values); defaults for optional paging; unknown fields rejected for change tools (`.strict()`); no `\p{…}` in
  patterns. Use the user's vocabulary, not internal column names, when they differ.
- **Output schema** + explicit mapper: return what answers the task, drop secrets and personal data the task does not
  need, rename confusing fields, convert enums to readable values, pass free text through `safeText(value, maxLength)` (default 200 characters: give long fields a larger limit). Lists return
  summaries and `has_more` (plus `page`/`page_size` or a cursor). Keep a result well under ~25,000 characters: return
  fewer rows rather than cutting text.
- **Annotations:** `READ_ONLY`, `PREPARE` or `APPLY` from `src/tools/types.ts`.
- **Errors:** `ToolError(kind, message)` where the message says what to do next ("Invoice 123 was not found. Check the
  number or use list_invoices."). Never include upstream bodies, stack traces, SQL or secrets.

### 3.3 Coverage table

Every inventory row gets exactly one disposition:

| Disposition | Meaning |
|---|---|
| `tool: <name>` | exposed by a named tool (possibly with others) |
| `prepare/apply: <name>` | a change, confirmed by a person |
| `full access only` | reachable via `list_api_requests` / `send_api_get` / `prepare_api_request` (3.4) |
| `excluded: <reason>` | not exposed, with one of the reasons below and a sentence of detail |

Valid exclusion reasons: *infrastructure* (health, metrics, token, login), *inbound* (webhooks/callbacks), *not
request/response* (WebSocket, SSE, gRPC streaming), *binary transfer* (file upload/download beyond what a tool can carry;
propose an alternative such as returning metadata and a link), *unsafe for an assistant* (irreversible bulk operations,
security administration) *with developer agreement*, *deprecated/duplicate* (name the replacement), *broken or
undocumented behaviour* (what you observed), *needs per-user identity* (see 2.6).

### 3.4 Full API access (optional)

For large APIs, the skeleton can expose every operation in the OpenAPI spec through four generic tools
(`API_FULL_ACCESS=on`, which requires `API_WRITES=on` and `WRITE_KEY`; `API_SPEC_PATH` relative to the repo root, with the
file kept in `servers/<name>/docs/upstream/`; `API_CONFIRM_GETS`; see README). Use it as a safety net for the long tail, not
instead of named tools for the main tasks: its answers are raw (no allow-list), so do not enable it where responses
contain data that must not reach the model. If the application already serves or builds an OpenAPI document (e.g.
`/swagger/v1/swagger.json`, `/openapi.json`, `/v3/api-docs`), save it to `servers/<name>/docs/upstream/` and use it. Do not
add a generator to the application; if none exists, say so and propose it to the developer.

### 3.5 Deliverable and checkpoint 2

Write `servers/<name>/docs/tool-catalogue.md` (one row per tool: name, kind, inputs, returns, use when, upstream calls,
fields never returned) and add the disposition column to the inventory. **Stop. Ask the developer to approve the
catalogue, the list of changes the assistant may prepare, and the exclusions.**

---

## Phase 4 — Implement with the skeleton

Work in this order and keep the build green between steps.

1. **Name the server** (done in 2.0; skip if the name is `example`): `git mv servers/example servers/<name>`, then run
   `git grep -n -e "servers/example" -e "@mcp-skeleton/example" -e "start:example"` and update every hit except in `docs/INTEGRATION_GUIDE.md` and `docs/MCP_BUILD_PROMPT.md` (root
   `package.json` scripts, `tsconfig.json`, `.env.example` files, chat `docs.ts` and `rag/tool.ts` defaults,
   `packages/rag/eval/*`, `deploy/appservice/*`, docs). Also set `SERVER_NAME` in `src/tools/types.ts` and the log prefix
   in `src/bootstrap.ts`. Rename `src/clients/example/` to `src/clients/<name>/` and the `ExampleClient`,
   `MockExampleClient` and `HttpExampleClient` names (`git grep -n Example`). Run `npx npm@11 install` so the workspace
   link follows the rename.
2. **Client interface** — `src/clients/<name>/types.ts`: upstream payload types mirroring the API (from DTOs or the
   OpenAPI schemas), and one interface method per upstream call the tools need. Return `undefined` for "not found" where
   the tool should say so precisely.
3. **HTTP client** — `http.ts`: one method per interface method, using the skeleton's `HttpClient`. `getJson` retries
   rate-limit and unavailable errors, so use it only for GETs without side effects; use `sendJson` / `sendOnce` (sent once,
   never retried) for changes and for GETs with side effects. URL-encode path values. Put every upstream quirk here with a
   comment (casing via `camelizeKeys`, odd status codes, pagination headers). Headers every request needs go in
   `defaultHeaders` in `buildClient()` in `bootstrap.ts`.
4. **Mock client** — `mock.ts`: small, obviously fake data in the real shape, enough for every tool's tests (including a
   not-found case). Never copy real customer data into fixtures.
5. **Trace templates** — `traced.ts`: one `"METHOD /path/{param}"` per method (the compiler enforces it).
6. **Schemas** — `src/schemas/`: shared input validators in `common.ts`; per resource, the output shape and the mapper.
7. **Tools** — one file per tool (or per prepare/apply pair) in `src/tools/`, copied from the closest example:
   `get-user.ts` (one record), `list-posts.ts` (paged list), `update-post.ts` (a change). For a create or delete, keep the
   same apply steps: key check → take once (`takeWrite` with its `kind`) → lock → re-read and compare fingerprint where a
   record exists → send once → read back → report `saved` / `saved_with_problems` / `not_saved` / `unknown`. Every
   `apply_*` checks `sameSecret` and `takeWrite` first and never returns its inputs.
   **Shapes the chat's Confirm card needs:** `prepare_*` returns `change_id`, `expires_in_minutes` and
   `changes: [{field, label, before, after}]` (`before: null` for a create, `after: null` for a delete), plus the record's
   `*_id` / `*_number` / `*_code` fields. `apply_*` returns `result`, `message`, `changes` and `other_changed_fields` (an
   empty array if not applicable). Other shapes get no Confirm button, so the change could never be applied.
8. **Register** each tool in `src/server.ts` and rewrite the server `instructions` there: what the server is for, how
   records are identified, which tool answers which question, and the data never returned.
9. **Remove the example** users/posts code (types, mock data, schemas, tools, tests, docs) once nothing uses it.
10. **Chat app** (if used): `apps/chat/src/config/app.ts`: name, tagline, `apiName` (same as `API_NAME`), domain rules,
    welcome questions, tool labels, trace words, `TRACE_SHOWN_ARGS` (identifiers only, never personal data).

---

## Phase 5 — Authentication and configuration

### 5.1 Configuration

- Add every new setting to the zod schema in `servers/<name>/src/config.ts` (with `superRefine` rules for combinations),
  use it in `bootstrap.ts`, and document it in `.env.example` with a comment and a safe default.
- Set `API_NAME`, `API_BASE_URL` (https; only `localhost` may be http), `API_AUTH` and its variables in `.env` for testing.
  `.env` is git-ignored; never commit it, never paste secrets in chat or code, never log them.
- Use per-environment values (dev/test/prod) through the environment, never through code branches.

- Change tools are registered only with `API_WRITES=on` and a `WRITE_KEY` of 32+ characters in the root `.env`; put the
  same `WRITE_KEY` in `apps/chat/.env.local`. Tests build the server with `writes` (see `tests/unit/update-post.test.ts`).

### 5.2 A custom authentication scheme

Implement `TokenProvider` in `packages/core/src/auth/token-provider.ts` (`getAuthHeaders()` returns headers; implement
`invalidate()` if it caches, so a 401 refreshes it), add a value to `API_AUTH` in `config.ts`, a case in
`tokenProvider()` in `bootstrap.ts`, and tests for header building, caching and failure (no secret in errors).
Examples: a login call that returns a session token, HMAC-signed requests, a token from a managed identity endpoint.

---

## Phase 6 — Validate

### 6.1 Automated tests (mock client, always)

Per tool, in `servers/<name>/tests/unit/`:

- success with the exact mapped output (including that dropped fields are absent);
- not found → `not_found`; invalid input rejected before any upstream call;
- upstream failures: auth (`unauthenticated` / `forbidden`), validation (`invalid_input`), conflict (`conflict`), rate
  limit (`rate_limited`, retryable) and unavailable (`upstream_unavailable`, retryable); other statuses give
  `upstream_error` — each with a safe message;
- for changes: prepare saves nothing; apply needs the key, works once, refuses another kind's change, detects a changed
  record, reports a lost or ignored write honestly.

Also: the catalogue test in `tests/integration/server.test.ts` (names, annotations, descriptions, output schemas),
`http-client.test.ts` (exact paths, query names and methods against a fake `fetch`), and config/auth tests.
Spy on mock methods **before** creating the server (the traced wrapper binds them at start).

### 6.2 Live tests (real application, when a test instance exists)

1. Start the application locally (or use its test environment) and fill `.env` with `API_CLIENT=http` and test credentials.
2. `npm run build`, then call every read tool at least once with real identifiers and check the outputs against the
   application's UI or database. An AI agent cannot drive `npm run inspect` (a browser tool, for the developer): write a
   small script in a scratch folder that starts `servers/<name>/dist/index.js` over stdio with the MCP SDK client
   (`Client` + `StdioClientTransport` from `@modelcontextprotocol/sdk`), calls each tool and prints the results.
3. Provoke the error paths: wrong id (404), invalid input (400/422), wrong or expired credentials (401), a role without
   permission (403) if one exists.
4. For changes, use test data only: prepare, confirm through the chat app (or call `apply_*` with `WRITE_KEY` from a
   script), then read the record back.
5. Record every difference between docs and behaviour in `servers/<name>/docs/api-mapping.md` under "Verified against the live API",
   and fix it in the HTTP client.

### 6.3 Evaluation questions

Write `servers/<name>/docs/evaluation.md` with 10 realistic, read-only questions a user of this application would ask that
need several tool calls each, with a single verifiable answer per question (a name, date, number or yes/no, with the
expected format stated) based on stable test data. Answer each one yourself through the tools and fix tools or descriptions
where you struggled. These questions become the regression check for future changes.

### 6.4 Done means

`npm test` and `npm run build` pass; every tool was called live (or the report says why not); the coverage table has no
row without a disposition; docs are updated.

---

## Phase 7 — Document search with Qdrant (optional, recommended)

Gives the assistant `search_docs`: answers about how the application works, what fields and statuses mean, and how tools
combine, with citations. The skeleton already implements it in `packages/rag` (readers, chunking, embeddings, Qdrant hybrid
search, reranking); you only configure and feed it. Ask the developer whether they want it and which documents may be used.

### 7.1 Requirements

- An embedding model on Azure AI Foundry / Azure OpenAI (e.g. `text-embedding-3-small`), optionally a rerank model
  (Cohere rerank on Foundry). Document text is sent to these models: confirm that is allowed for the documents.
- Qdrant 1.20.x, listening on `127.0.0.1` only, with an API key.

### 7.2 Run Qdrant locally

Either the binary (no Docker; this is what the App Service deploy uses):

```bash
# Linux x86_64: qdrant-x86_64-unknown-linux-musl.tar.gz for v1.20.3 from github.com/qdrant/qdrant/releases
# (macOS/Windows: the matching release asset, or Docker below)
mkdir -p ~/.local/qdrant/1.20.3 && tar -xzf qdrant-*.tar.gz -C ~/.local/qdrant/1.20.3
QDRANT__SERVICE__API_KEY=<random 32+ chars> QDRANT__STORAGE__STORAGE_PATH=./apps/chat/data/qdrant \
  ~/.local/qdrant/1.20.3/qdrant --config-path deploy/qdrant/config.yaml
```

or Docker (keeps the index in `apps/chat/data/qdrant`):
`docker run -p 127.0.0.1:6333:6333 -v "$PWD/apps/chat/data/qdrant:/qdrant/storage" -e QDRANT__SERVICE__API_KEY=<key> qdrant/qdrant:v1.20.3`

### 7.3 Configure

| Where | Settings |
|---|---|
| Chat app (`apps/chat/.env.local`) — indexes and searches | `RAG_BACKEND=qdrant`, `QDRANT_URL=http://127.0.0.1:6333`, `QDRANT_API_KEY`, `FOUNDRY_BASE_URL`, `FOUNDRY_API_KEY`, `FOUNDRY_EMBED_MODEL`, optional `FOUNDRY_RERANK_MODEL`, `FOUNDRY_EMBED_BASE_URL`/`FOUNDRY_EMBED_API_KEY` (embedding model in another resource), `RAG_CACHE_PATH`, `DOCS_DIR` |
| MCP server (root `.env`) — `search_docs` for other MCP clients | `QDRANT_URL`, `QDRANT_API_KEY`, `FOUNDRY_BASE_URL`, `FOUNDRY_API_KEY`, `FOUNDRY_EMBED_MODEL`, `FOUNDRY_RERANK_MODEL`, `DOCS_DIR`; `RAG_SYNC=on` only when no chat app does the indexing |

Use the same embedding model everywhere: collections are per model (`docs__<model>`). The MCP server has no separate
embedding-resource settings: if the chat uses `FOUNDRY_EMBED_BASE_URL`, point the server's `FOUNDRY_BASE_URL` /
`FOUNDRY_API_KEY` at that embedding resource. Use an **absolute path** for `DOCS_DIR` (and `GUIDE_DIR` if set): the chat
resolves relative paths from `apps/chat/`, while the MCP server and `packages/rag/eval/*` resolve them from the repo root.

### 7.4 Feed it

- Put the application's user guides, functional specs, API reference (OpenAPI JSON/YAML is understood), glossaries and
  runbooks in `servers/<name>/docs/upstream/` (git-ignored, so confidential files stay out of git) or in `DOCS_DIR`.
  Supported: PDF, DOCX, Markdown, OpenAPI, XLSX/CSV, EML/MSG.
- Write `servers/<name>/docs/endpoint-guide.md`: short recipes for combining the tools, such as
  "From an order to its invoice: get_order, then get_invoice with its invoice number". The assistant reads it through `search_docs`; it is indexed as internal guidance
  with `tool-catalogue.md` and `api-mapping.md` (if you renamed the server, step 1 of Phase 4 updated the folder paths).
- Index: start the chat app (it keeps the index in step with the folders) or run
  `npx tsx --env-file=apps/chat/.env.local packages/rag/eval/index-docs.ts` and check the printed passage count and
  "unreadable" list.

### 7.5 Verify

Ask three questions whose answers are only in the documents and check that the answers cite the right document and page.
For a measured check, use `packages/rag/eval/` (build a question set, run, optional judge). After changing a reader or the
chunker, bump `FORMAT` in `packages/rag/src/search.ts` so everything is re-read.

---

## Phase 8 — Document and report

Update `servers/<name>/docs/` (`endpoint-inventory.md`, `tool-catalogue.md`, `api-mapping.md`, `endpoint-guide.md`,
`evaluation.md`), `README.md` (server name, what it covers), `.env.example`, and the chat config. Then report to the
developer:

1. **Coverage:** counts (endpoints found / exposed by named tools / changes with Confirm / full access only / excluded),
   and the excluded endpoints with reasons.
2. **Tools:** the final catalogue.
3. **Auth and configuration:** scheme, settings added, roles the MCP identity needs.
4. **Verification:** commands run and results; which tools were called live; evaluation results.
5. **Open questions and risks:** code-vs-docs disagreements, endpoints that behaved unexpectedly, per-user permission gaps,
   data you chose not to return.
6. **What you changed outside `servers/<name>/`** (should be only config, docs and chat config).

---

## Anti-patterns (do not)

- Guess endpoints from naming conventions without finding them in code or docs.
- Return whole upstream objects (`return response` or `{...dto}`) instead of a mapper.
- Put credentials, tenant ids or URLs in code, tests or committed files.
- Expose a change as a direct tool, retry a write automatically, or let `apply_*` run without the key.
- Swallow upstream errors or forward their bodies to the model.
- Call the application's database or import its code instead of calling its API.
- Silently drop endpoints, or silently change the application to make integration easier.
