# Chat app

A chat that answers from your MCP server's tools and your documents, with an optional 3D guide.
It works with any MCP server that follows the skeleton's conventions; everything project-specific is in
[`src/config/app.ts`](src/config/app.ts).

## Setup

Set up and start the app as described in the [root README](../../README.md).
To build beside a running copy, use another folder: `NEXT_DIST_DIR=.next-test npm run build:chat`.
Building into the folder a running copy uses breaks that copy.

| Address | What it does |
|---|---|
| `/?demo=1` | The tour simulation |
| `/?demo=day` | A short made-up answer |
| `/?demo=trace` | A made-up answer that shows every part of the trace |
| `/?events=1` | Live events, and a list to hold the robot in one state |

Simulations are scripted in the browser. They use made-up data, send nothing to the model or the API, and are marked "Simulation".

## Making it yours

Edit `src/config/app.ts`:

| Export | What it sets |
|---|---|
| `APP` | name, tagline, and the plain name of the upstream system |
| `DOMAIN_RULES` | the project part of the system prompt: how records are identified, which tool answers what |
| `WELCOME` | the welcome screen's heading and example questions |
| `TOOL_LABELS`, `TOOL_WORDS`, `ENDPOINT_WORDS` | plain words for each tool and endpoint in the activity line and the trace |
| `TRACE_SHOWN_ARGS` | argument names whose values may appear in the trace (everything else is hidden) |
| `CARDS` | optional custom result cards per tool; without one, results are drawn generically |

Conventions the chat relies on (the skeleton server follows them):
- `prepare_*` tools return `{ change_id, changes: [{ field, label, before, after }], expires_in_minutes }` and save nothing.
  The card's Confirm button calls `/api/confirm-update`, which calls the matching `apply_*` tool with `WRITE_KEY`.
- Every `apply_*` tool is hidden from the model.
- List results may carry `page`, `page_size`, `total`, `has_more`; they are shown in the table foot.
- Upstream request traces travel in the tool result's `_meta["mcp/trace"]` (endpoint templates only).

## How it fits together

```mermaid
flowchart LR
  Person --> Chat[Chat page]
  Chat -->|question| Server[Chat server]
  Server <--> AI[Azure AI model]
  Server <-->|search_docs| Docs[Document search]
  Server <-->|tools| MCP[MCP server]
  MCP <--> API[Your API]
  Server -->|answer stream| Chat
  Chat --> T[StreamTranslator]
  Script[Simulation script] --> T
  T --> Bus[Event bus]
  Bus --> Robot[Robot states]
  Bus --> Work[Work map]
  Robot --> Views[3D scene or Simple mode]
  Work --> Views
  Robot --> Sound
```

The pictures only listen. They never call the model, the API or the documents.

| Folder in `src` | Job |
|---|---|
| `config` | everything project-specific |
| `events` | Event types, bus, stream translator, simulation scripts |
| `experience/robot` | Robot states, 3D robot, flat robot |
| `experience/work` | What the answer did |
| `experience/scene`, `world`, `visualisers` | The 3D scene and the Trace World |
| `experience/audio` | Sounds |
| `lib/trace`, `trace` | How each answer was made (server side, browser side) |

## Events

Defined in `src/events/types.ts`. Every event also carries `at` (time) and `simulated`.

| Event | Sent when |
|---|---|
| `user.typing` | typing starts or stops |
| `llm.request.start`, `llm.token`, `llm.request.end` | a question is sent, text arrives, the answer ends |
| `rag.query.start`, `rag.chunks`, `rag.chunks.used` | a document search starts, finds passages, a passage is cited |
| `plan.created`, `plan.step.update` | a plan appears, a step changes |
| `mcp.call.start`, `mcp.call.success`, `mcp.call.error` | an MCP tool call starts, works, fails |
| `chart.shown` | a chart is drawn |
| `confirm.needed`, `confirm.done` | a prepared change waits, or is decided |
| `chat.reset` | another chat is opened |

## Robot states

| State | Cause |
|---|---|
| `idle` | nothing is happening |
| `listening` | the user is typing |
| `thinking` | a question was sent, no text yet |
| `guiding` | a plan has steps left |
| `retrieving` | a document search is running |
| `calling_tool` | an MCP tool call is running |
| `streaming` | text is arriving |
| `success` | the answer ended and its lookups worked, or a change was saved |
| `error` | a lookup or the answer failed |
| `needs_input` | a change waits for a person |

To swap in a Blender robot (GLB), see [src/experience/README.md](src/experience/README.md).

## Rules for pictures

- Every animation comes from an event.
- The event viewer shows names and counts only. The work map shows what was sent and received, with private fields already removed by the MCP server.
- The result of a prepared change is never kept in the work store, because it carries the confirming code.
- The browser stores only the view and sound choices.

## Performance and fallbacks

| Level | When | What changes |
|---|---|---|
| Full 3D | capable devices | shadows, up to 1.75 pixel ratio |
| Lite 3D | frames slower than 22 ms | no shadows, pixel ratio 1 |
| Low 3D | frames slower than 30 ms | pixel ratio 0.7 |
| Simple mode | frames slower than 60 ms, no WebGL, weak or small device, or by choice | flat robot and map, no WebGL |

3D code loads only in 3D mode. Drawing stops while the tab is hidden. There are no model, picture or sound files to download; the budget for any that are added is 5 MB.

## Accessibility

- With "reduce motion" on, poses are still and Simple mode is the default.
- Sound is off until turned on. Sounds never replace on-screen text.
- Answers are read out once, when complete. Everything in the 3D view is also in the flat trace.
- The chat list, quick actions and details work with a keyboard. Escape closes the chat list.

## Tests

`npm test` covers the logic. `smoke/smoke.mjs` walks through a simulation in a real browser; its first lines say how to run it.

## Known gaps and ideas

- Not built: voice, first-visit tour, control tower view, nudges, vibration on phones.
- Below 1,180 pixels wide, the 3D scene is a small strip.
- Quality only steps down; switch modes to start at full again.
