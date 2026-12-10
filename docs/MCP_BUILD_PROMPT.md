# Build an MCP server for my application

## For the developer (AI: skip this section)

1. Clone the MCP skeleton and put your application's code in the same file tree, side by side:

   ```
   workspace/
     mcp-skeleton/     ← this repository
     my-app/           ← your application
   ```

   Open the parent folder (`workspace/`) in your editor. Opening the skeleton folder and adding your app with Claude Code's
   `/add-dir` or VS Code's **File › Add Folder to Workspace** works too.
2. Fill in **About my application** below (or fill in a copy outside the repository; don't commit your filled-in
   version). Write "unknown" where you don't know: the AI will find out from the code.
3. Start a new chat in agent mode (Claude Code, or GitHub Copilot **Agent**), attach this file **and**
   `INTEGRATION_GUIDE.md` (Copilot: drag them into the chat, or type
   `#file:mcp-skeleton/docs/MCP_BUILD_PROMPT.md #file:mcp-skeleton/docs/INTEGRATION_GUIDE.md`), and send:
   **Follow the attached prompt.**
4. Answer its questions and approve its two checkpoints (the endpoint list, then the tool list).

Never paste passwords, tokens or keys into the chat: put them in the `.env` file when the AI asks.

---

You are going to turn the MCP skeleton into a working MCP server for my application, so AI assistants can use my
application's API through MCP tools. The attached **INTEGRATION_GUIDE.md** is the procedure: follow it from Phase 1 to
Phase 8, including its rules, its two checkpoints and its final report. This prompt tells you about my project and how
to start.

## About my application

- **Name:** [e.g. Fleet Manager]
- **What it does and who uses it:** [one or two sentences]
- **Folder of the application code:** [path from the folder you opened in the editor, e.g. my-app; or "find it"]
- **Folder of the MCP skeleton:** [path from the folder you opened in the editor, e.g. mcp-skeleton; or "find it"]
- **Name for the MCP server:** [short, kebab-case, e.g. fleet-manager; or "suggest one"]
- **API documentation (if any):** [OpenAPI/Swagger URL or file, Postman collection, wiki page; or "none"]
- **Test instance I can use:** [base URL of a dev/test environment, or "I can run it locally", or "none"]
- **Account the MCP server can use on the test instance:** [e.g. "service principal with Reader role", "test user", "none yet"; put secret values in .env, not here]
- **How to run the application locally (if allowed):** [commands, or "don't run it"]
- **Do users see different data depending on their role?** [yes / no / unknown]
- **How the API authenticates callers (if known):** [e.g. Entra ID client credentials, API key header, JWT; or "unknown"]
- **What people will ask the AI to do:** [3–5 example questions or jobs, e.g. "Which vehicles are due for service this week?"]
- **Changes the AI may prepare (a person always confirms):** [e.g. "create and update bookings; never delete"; or "none, read-only"]
- **Data that must never be returned:** [e.g. ID numbers, salaries, home addresses; or "unknown"]
- **Document search (Qdrant):** [yes/no; if yes, which documents may be used and whether they may be sent to our Azure AI Foundry models]
- **Chat app:** ["yes, set it up" or "MCP server only"]

## How to start

1. **Find both projects.** Locate the MCP skeleton (it has `AGENTS.md`, `packages/core/` and `docs/INTEGRATION_GUIDE.md`) and my application (the folder given above, or the other project in this file tree). If
   you find more than one candidate, or cannot read the application folder, stop and ask me. With Claude Code I can add a
   folder with `/add-dir`; with Copilot I can use File › Add Folder to Workspace.
2. **Work inside the skeleton.** All files you create or change belong in the skeleton folder. Run every command
   (`npx npm@11 install`, `npm test`, `npm run build`, `npm run inspect`) from the skeleton's root. Read the skeleton's
   `AGENTS.md` and follow its conventions, even if my application has its own instruction files. Every relative path in
   INTEGRATION_GUIDE.md and AGENTS.md (`README.md`, `.env`, "root `.env`", `servers/<name>/`, `apps/chat/`, `deploy/`,
   `$PWD`) means the skeleton's root, never the editor's root or my application. If your terminal starts in the editor's
   root, `cd` into the skeleton first.
3. **My application is read-only for you.** Read as much of it as you need; do not edit, format, install into, build or
   commit to it, unless I explicitly ask. You may run it locally for testing only if I agree and tell you how. This overrides the guide
   where it says to run the application or its route-listing tools (`rails routes`, `php artisan route:list`, …): ask me first.
4. **Follow INTEGRATION_GUIDE.md from "Rules for the assistant" onward.** Skip its "How to use this guide" section: it
   is for developers and assumes the skeleton is the opened folder. Start with Phase 1, then Phase 2 step 2.0 (agree the
   server name with me and do the rename before writing any other file). During the rename, do not change
   `docs/INTEGRATION_GUIDE.md` or `docs/MCP_BUILD_PROMPT.md`.
5. **Checkpoints:** stop after the endpoint inventory (Phase 2) and after the tool catalogue (Phase 3) and wait for my
   approval. Ask me whenever the code and documentation disagree, or something in "About my application" is unknown and
   you cannot find it in the code.
6. **Secrets:** when you need credentials, tell me which variables to put in the skeleton's `.env` (and
   `apps/chat/.env.local` for the chat app). Never ask me to paste them into the chat and never write them into files
   you create.
7. **Resuming and git:** if `servers/<name>/docs/endpoint-inventory.md` already exists, read it and continue from the
   last finished phase instead of starting over. Do not commit or push unless I ask (`git mv` during the rename is fine).

## What I expect at the end

- A working MCP server in the skeleton (`servers/<name>/`) exposing my application's API as tools, with every endpoint
  accounted for: exposed, confirmed-change, full-access only, or excluded with a reason.
- Tests and build passing, and every tool called against my application's test instance, or a clear note of why not.
- Updated docs in `servers/<name>/docs/` (endpoint inventory, tool catalogue, API mapping, endpoint guide, evaluation
  questions) and `.env.example`.
- If I asked for them: document search on Qdrant and the chat app configured for my application.
- The final report from Phase 8 of the guide: coverage counts, the tool list, excluded endpoints with reasons, auth and
  settings, what you ran and the results, open questions and risks.
