## Behaviour changes

- `cn` no longer runs `npx -y mcp-remote` by itself. When a remote MCP server answers with an authentication error (HTTP 401), `cn` used to download and start the `mcp-remote` package to sign in, without asking. Now it starts nothing: the server shows as failed, with a note that says what happened and how to allow the sign-in. To turn it back on, set `CONTINUE_MCP_REMOTE_FALLBACK=1` in your environment and start `cn` again. With it on, `cn` says on the server's entry that it is running `npx -y mcp-remote` for it. Headless runs never use it, as before.
- With `CONTINUE_MCP_REMOTE_FALLBACK=1`, only a real HTTP 401 starts the `mcp-remote` sign-in. A 405, or an error that only has "401" or "Unauthorized" in its text, no longer does. A server that answers 405 to the newer HTTP transport is now tried over SSE, as other failures are.

## Fixes

- `cn` no longer waits without limit on a model that has stopped sending. When the reply is silent for 2 minutes (10 minutes before it starts; 5 and 30 minutes for a server on your machine or local network), `cn` ends the request and fails it with a message that says how long the model was silent, so headless runs, `cn serve` and Loop workers see a failure and not a finished answer. The text that arrived stays on screen but is not added to the conversation. A stall during auto-compaction leaves the conversation as it was. Send "continue" to ask again. These are the limits the editor already uses. `CONTINUE_STREAM_STALL_SECONDS=0` turns the limit off, and a number sets it in seconds.
