# 3D guide

The scene only listens to `src/events/bus.ts`. It never calls the chat, the API or the documents.

| Robot state | Real event |
|---|---|
| idle | nothing is happening |
| listening | the user is typing |
| thinking | a question was sent, no text yet |
| guiding | a plan has steps left |
| retrieving | a document search is running |
| calling_tool | an MCP tool call is running |
| streaming | text is arriving |
| success | the answer finished and its lookups worked, or a change was saved |
| error | a lookup or the answer failed |
| needs_input | a prepared change waits for a person |

Test every state with `?events=1` and the "Robot" list.

**Swapping in a Blender robot (GLB):** replace `robot/Robot3D.tsx` and keep its props (`state`, `still`).
Nodes: `Root`, `Body`, `Head`, `Visor` (plane with the face texture), `ArmL`, `ArmR`, `Thruster`.
Clips: one per state, using the names in the table.
The file must stay under 5 MB and be served by this app.

## Trace World: how an answer was made

Every answer records a trace: what really happened, step by step. The flat view and the 3D world show the same facts.

**Where the facts come from (all measured on the server, times in ms from the start of the answer):**
- `packages/core/src/trace.ts`: each upstream API request a tool makes (endpoint **template**, status, attempts, time, item count). It travels in the MCP result's `_meta["mcp/trace"]`, never in the text the model reads.
- `packages/rag` `DocSearchResult.diagnostics`: collection, retrievers, fusion, candidates, scores before and after reranking, embed/search/rerank times. Qdrant only; the older SQLite search records only the total time.
- `src/lib/trace/tracer.ts` turns these into spans and streams them as `{type:"span"}` events. `src/lib/trace/allow.ts` decides what may be shown (deny by default: request bodies, API parameter values, change ids and write keys are "hidden for privacy"; the ids a project may show are listed in `config/app.ts` → `TRACE_SHOWN_ARGS`). "Used" passages come only from the `[S#]` marks in the answer.
- Spans are saved with the message (`UiMessage.trace`, in `chat.db`) and come back when a chat is reopened. Nothing goes to browser storage except the chosen detail level (`app-trace-level`).

**Browser side:**
| File | Job |
|---|---|
| `src/trace/model.ts` | merge spans (any order, duplicates, broken ones dropped), stations, `summaryOf`, `traceAt` (replay), `partialWhy` |
| `src/trace/view.ts` | facts per level, bays, rerank movement, table rows |
| `src/trace/scene-link.ts` | what the flat view and 3D share: picked station, replay moment, 3D clicks |
| `components/TraceView.tsx` | the flat trace: station strip, Simple/Details/Technical, replay, table |
| `experience/world/stations.ts` | 3D layout (pure, tested): positions, doors, similarity dots, cargo, travel speed |
| `experience/world/TraceWorld.tsx` | the 3D stations, paths, lamps, library dots, warehouse doors, courier drones |

**Stations:** Chat Gate (question) · Thinking Tower (each AI round) · Library (document search) · MCP Dock (each MCP tool) · API Warehouse, named after `APP.apiName` (each upstream request, one bay door each) · Chart and Plan Office · Confirm Desk (prepared changes) · Answer Pier (the answer).

**Rules:** the canvas is `aria-hidden`; everything in it is also text in `TraceView`, which is the keyboard and screen-reader way in. Reduced motion: the robot and camera cut instead of flying, lamps do not pulse, no drones. On `low` quality the camera cuts too; drones only on `full`. Library dots: nearer the middle = better score; distance is not a real position in the index. The "fingerprint" grid is drawn from the search words, not the real embedding.

**The tour** (`world/tour.ts`, driven in `scene/Experience.tsx`): when an answer starts, the robot visits one stop per step in the order the steps started (parallel API requests are one Warehouse stop, followed by a walk back through the Dock). Each stop takes about 3 s (1.5 s walking an arc, 1.5 s at the station; longer at the Warehouse), on real time, so a slow device draws fewer frames but keeps the pace. The robot waits at the last stop while the answer is still running and keeps touring after it ends; with more than 8 stops ahead it goes twice as fast. While it tours, the camera rises to a map view of the whole deck; legs are numbered arcs at different heights, drawn as the robot walks them. A caption over the scene (`world/tour-caption.ts`, `TourCaption` in `components/Guide.tsx`) says the step in plain words and, the first time, what the station is. It is aria-hidden like the canvas: the live "Now at the …" line and the flat trace say the same. Reduced motion: same pace, the robot and camera cut. A switch at the bottom right ("Camera while the robot works": Map / Robot's eyes, `world/camera-choice.ts`, kept in `localStorage` as `app-trace-camera`) swaps the map for a chase camera behind and above the robot (`chaseView` in `world/stations.ts`); the robot turns to face where it is going. Robot's eyes is off with reduced motion.

**Try it:** `?demo=trace` (simulated, about 20 s: search, a lookup with one retry, a lookup that times out and is asked again, a chart, an answer citing one passage). `?events=1` lists the live spans.
