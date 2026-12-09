# Endpoint guide — how to combine the tools

Read by the assistant through `search_docs` (when document search is on). Write it as short recipes.

## From a post to its author
1. `get_post` with the post id.
2. `get_user` with the post's `user_id`.

## Everything a user wrote
1. `get_user` with the user id (to name them).
2. `list_posts` with `user_id`; follow `has_more` with `page` + 1.

## Change a post
1. `get_post` to show the current values.
2. `prepare_post_update` with only the fields the person asked to change.
3. The person presses Confirm on the card. Read the post again to check.
