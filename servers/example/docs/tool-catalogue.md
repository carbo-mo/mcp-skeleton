# Tool catalogue — example server

One row per tool. Keep this in step with `src/server.ts` (the integration test checks the read-only list).

| Tool | Kind | Input | Returns | Use when | Upstream |
|---|---|---|---|---|---|
| `get_user` | read | `user_id` | name, username, company, website | someone asks who a user is | `GET /users/{id}` |
| `list_posts` | read, paged | `user_id?`, `page`, `page_size` | post summaries + `has_more` | finding post ids, what a user wrote | `GET /posts` |
| `get_post` | read | `post_id` | title, full text, author id | reading one post | `GET /posts/{id}` |
| `prepare_post_update` | prepare (`API_WRITES=on`) | `post_id`, `changes{title?,body?}` | `change_id` + before/after | the person asks to change a post | `GET /posts/{id}` |
| `apply_post_update` | apply (interface only) | `change_id`, `write_key` | saved / saved_with_problems / not_saved / unknown | a person pressed Confirm | `GET`, `PUT /posts/{id}`, `GET` |
| `list_api_requests` | read (`API_FULL_ACCESS=on`) | `search?`, `request_id?` | requests in the spec / one request's inputs | finding a request no named tool covers | — (spec) |
| `send_api_get` | read (`API_FULL_ACCESS=on`) | `request_id`, `params` | raw answer (capped) | reading what no named tool returns | any GET |
| `prepare_api_request` | prepare (`API_FULL_ACCESS=on`) | `request_id`, `params`, `body_json` | `change_id` + the request | any write from the spec | — |
| `apply_api_request` | apply (interface only) | `change_id`, `write_key` | ok / refused / unknown | a person pressed Confirm | the prepared request |
| `search_docs` | read (Qdrant + Foundry set) | `query`, `source`, `limit` | passages with document, section, pages | what terms mean, how tools combine | Qdrant |

## Never returned
Email, phone and address of users (see `src/schemas/user.ts`). The full-access tools return raw answers:
the allow-list does not apply to them, so only switch them on where that is acceptable.
