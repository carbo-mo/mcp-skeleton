# API mapping — example server

Upstream: JSONPlaceholder (`https://jsonplaceholder.typicode.com`), a free fake REST API. Writes are
accepted but not stored, so `apply_post_update` against it reports `not_saved`; the mock client stores them.

| Client method | Request | Notes |
|---|---|---|
| `getUser(id)` | `GET /users/{id}` | 404 → `undefined` (tool says "not found") |
| `listPosts({userId,start,limit})` | `GET /posts?userId=&_start=&_limit=` | the tool asks for one extra row to know `has_more` |
| `getPost(id)` | `GET /posts/{id}` | 404 → `undefined` |
| `updatePost(post)` | `PUT /posts/{id}` with the whole record | never retried |
| `sendRequest(r)` | any request from the OpenAPI spec | full access only; sent once, raw answer |

Trace templates for each method are in `src/clients/example/traced.ts`.

## Verified against the live API
Record here what you checked against the real system and how it differs from its spec (casing,
status codes, required parameters, fields it erases when left out). Put the workaround in the HTTP client.
