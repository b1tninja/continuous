## Fixes

- In the terminal agent, Stop (Esc or Ctrl+C) now ends a running command together with every process it started. The result says you stopped it and keeps the output it had printed. Commands you moved to the background keep running. When it cannot be confirmed that a command ended (always the case in a container or WSL), the result says it may still be running and how to end it.
- Stop also cancels a call running on an MCP server, ends the wait before a retry, and ends the compaction that runs before a message is sent. That message is then not sent; press Up to get it back.
- After Stop, actions that had not started yet are not run or asked about.
- A turn you stopped that finishes late no longer removes the progress line or the Stop control from the turn you started after it.
