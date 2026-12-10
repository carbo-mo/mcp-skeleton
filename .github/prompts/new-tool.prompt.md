---
name: new-tool
description: Add one MCP tool to the server, following the skeleton's conventions
agent: agent
argument-hint: <what the tool should answer or do, and the upstream endpoint(s)>
---

Add an MCP tool for what the user described after the command. Conventions: [AGENTS.md](../../AGENTS.md); full design rules: Phase 3 of [the integration guide](../../docs/INTEGRATION_GUIDE.md).
Steps:
1. Copy the closest existing tool of the same kind in `src/tools/` (one record / paged list / a prepare_* + apply_*
   pair, registered only when writes are on). If the skeleton's originals were removed, they are `get-user.ts`,
   `list-posts.ts` and `update-post.ts` in git history (`git log --diff-filter=D --name-only -- '*/src/tools/*'`).
2. Add the client method to the interface in `src/clients/<api>/types.ts`, then to `http.ts`, `mock.ts`
   (sample data) and its endpoint template in `traced.ts`.
3. Add input validators to `src/schemas/common.ts` if shared, and an output shape + explicit allow-list
   mapper (no spreads of upstream data; free text through `safeText`).
4. Write the tool file: description says what it returns, when to use it and which tool to use instead;
   an `apply_*` tool must check `sameSecret(write_key, …)` and then `takeWrite(…, kind)` before anything else, and
   never return its inputs (the interface sends it WRITE_KEY); correct annotations (`READ_ONLY`, `PREPARE` or `APPLY`); handler wrapped in `runTool`; expected failures
   as `ToolError(kind, safe message)`.
5. Register it in `src/server.ts` and mention it in the server instructions.
6. Tests: a unit test with the mock client (happy path, not found, privacy of dropped fields), and update
   the catalogue test in `tests/integration/server.test.ts`.
7. Update `docs/tool-catalogue.md`, `docs/api-mapping.md` and, if it combines with others, `docs/endpoint-guide.md`.
8. Chat app: a plain-words label in `apps/chat/src/config/app.ts`.
9. `npm test` and `npm run build` must pass.
