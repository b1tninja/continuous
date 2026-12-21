## New

- An MCP server that is connecting again after it was connected now reads "Reconnecting" in Settings > MCP servers, with one sentence under its name: how long ago it disconnected and for how long its tools stay offered. A server that stopped by itself says so, and that nothing reconnects it until you reload it. Both show at once, without a config reload and without changing the tool list sent to the model.
- Each MCP server card has a "Details" disclosure, closed until you open it, with two tables. Connection: the state and since when, how long it has been connected, the time the last connect took, connects and disconnects (and how many of those the server did by itself), the last connection error and when, tool-list changes received and how many reloaded the config, and the transport. Calls, since the editor started: sent, failed, timed out, waited for the server to connect, not sent because it was not connected, total time and the last call's time. A time that does not exist yet says "none yet". The numbers are kept in memory only, are reset when the editor restarts, and never include a tool's arguments or its result.
- `cn`: `/mcp status` prints every MCP server's state and the same counts as plain text, and a server's page in `/mcp` shows them too.

## Behaviour changes

- `cn`: restarting an MCP server from `/mcp`, or a config reload that reconnects the servers, no longer takes the server's tools out of the next request while it connects. Its last tool list stays offered for 30 seconds, as in the editor, so a server that comes back with the same tools does not change the request or end the prompt cache. A server you stop is not held.
- `cn`: a call to a tool whose MCP server is reconnecting waits for it, for at most 15 seconds, and then runs. Before, it was answered "Tool not found".

## Fixes

- `cn`: an MCP server that went away stayed "connected" in `/mcp`, and a call to its tool failed without naming the server. It now reads as stopped, with when, and the call is answered at once with the server's name, its state and what to do instead.
- A tool result for a call that gave up waiting on an MCP server said "still connecting" for a server that was reconnecting.
