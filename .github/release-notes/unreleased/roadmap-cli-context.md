## New

- `/context` in `cn` shows what fills the context window: tokens by category, tool definitions by group and MCP server with how often they were used, the largest items, how much of the prompt matched the previous request, the prompt cache summary, and the session's usage and cost. It warns when the context is over the window and also shows how much memory the session holds. `cn serve` returns the same figures, names and counts only, in the `context` field of `GET /state`.
- `/copy` in `cn` copies the last reply as Markdown with secrets masked. `/copy 2` copies the one before and `/copy code` copies its last code block. It works over SSH and inside tmux and GNU screen.
- `cn serve` reports progress against `--max-budget-usd` and a loop's cost limit in `context.budgets` of `GET /state`. `/context` shows the same for a session whose loop has a cost limit.
- `GET /state` in `cn serve` reports `promptCache.readShare`, and `promptCache.expectedRebuilds` with the cause of the latest one.

## Behaviour changes

- `cn` counts a prompt cache rebuild after a model switch, a compaction or tool results left out to fit as an expected rebuild with its cause, and no longer as a miss.
- `cn` no longer counts a subagent's requests, or the request that writes a compaction summary, as prompt cache misses.
