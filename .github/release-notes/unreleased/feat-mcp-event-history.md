## New

- Each MCP server now keeps a history of what happened to it: when it connected and how long that took, when it did not start and why, when a server that had been running stopped and how long it had been up, each automatic restart, and when its tools left the model's list because it did not come back. Open **History** on a server's card, next to **Show log**. Before, the card showed only the latest error, and the next attempt erased it, so "it was fine at 4:44, stopped at 6:02 and has not come back" could not be read afterwards. A server that fails over and over is one line with a count, not a page.
- The same events are written to `~/.continuous/mcp-events.jsonl` (about 1 MiB, then moved to `mcp-events.1.jsonl`), so they survive a window reload. It holds the time, the server's name, what happened and a one-line reason with recognised secrets removed. It holds no arguments, environment or headers, and it stays on your machine.

## Fixes

- The warning triangle above the chat now leads to the **MCP servers** page when every error in it is about an MCP server, and its tooltip names the servers ("A problem with MCP server Datadog. View MCP servers"). Before, it said "View configuration errors" and opened the Configs page, which has nothing to do with a server that did not start. With a config error or a missing key in the list it still opens the Configs page.
