---
description: Turn this skeleton into an MCP server for your application's API (give it the API docs or an OpenAPI spec)
argument-hint: <what the app is, and where its API docs or spec are>
---

Connect this MCP skeleton to the application described here: $ARGUMENTS

Work through these steps in order. Read CLAUDE.md first; follow its conventions exactly.

1. **Understand the API.** Read the docs or spec the developer gave (ask for them if missing). List the
   resources, how each record is identified, auth scheme, paging, error codes, rate limits, and any write
   endpoints. If a spec file is confidential, put it in `servers/<name>/docs/upstream/` (git-ignored).
2. **Agree the tool list before coding.** Propose 3–10 tools as a table (name, read/prepare, input, returns,
   upstream request, fields never returned). Prefer tools that answer real questions over one tool per
   endpoint. Ask the developer to confirm or change it. Ask which personal or secret fields must never leave.
3. **Rename the server** (if they want a name other than `example`): `git mv servers/example servers/<name>`,
   then update the package name `@mcp-skeleton/<name>`, `SERVER_NAME` in `src/tools/types.ts`, the log prefix in
   `src/bootstrap.ts`, root `package.json` scripts, root `tsconfig.json`, `deploy/appservice/*` and `vitest.config.ts` if needed.
4. **Client layer** (`src/clients/<name>/`): replace `types.ts` (upstream payload types + the client
   interface, one method per call), `http.ts` (paths, query names, quirks), `mock.ts` (small fake data in the
   same shape), `traced.ts` (one endpoint template per method).
5. **Auth**: set `API_AUTH` and its variables in `.env.example`. If the scheme is not one of none/bearer/basic/
   api_key/oauth, add a `TokenProvider` in `packages/core/src/auth/token-provider.ts` and a case in `bootstrap.ts`.
6. **Tools**: one file per tool in `src/tools/`, copied from the nearest example (`get-user.ts` for one record,
   `list-posts.ts` for a paged list, `update-post.ts` for a change). Schemas and allow-list mappers in
   `src/schemas/`. Register each in `src/server.ts` and rewrite the server instructions there.
7. **Remove what is left of the example** (users/posts) once your tools replace it.
8. **Tests**: update `tests/` — catalogue test, one unit test file per tool (mock client), HTTP client paths,
   config/auth. Run `npm test` and `npm run build`; both must pass.
9. **Docs**: rewrite `docs/tool-catalogue.md`, `docs/api-mapping.md`, `docs/endpoint-guide.md`.
10. **Chat app**: edit `apps/chat/src/config/app.ts` (name, description, domain rules, starters, tool labels).
11. **Try it live**: with `API_CLIENT=http` and real credentials in `.env`, run `npm run build && npm run inspect`
    and call each tool once. Record what differed from the docs in `docs/api-mapping.md`.

Report the final tool list, what you verified live, and anything you skipped.
