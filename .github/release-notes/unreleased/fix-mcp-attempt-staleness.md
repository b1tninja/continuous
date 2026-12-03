## Fixes

- Refreshing an MCP server that is slow to answer no longer leaves it connected but unable to respond: the old connection is closed once, and the new one stays in place.
- A slow or replaced MCP connection attempt can no longer overwrite the new attempt's tools, warnings and errors, or show a "requires sign-in" notice that belongs to an earlier try.
- An MCP server whose sign-in lookup fails, or whose setup stalls, now shows an error and times out like any other failed connection, instead of staying on "connecting".
- Turning an MCP server off while it is closing, or connecting one right after, no longer leaves the wrong status, and a disabled server no longer comes back as connected.
- Quitting or removing an MCP server now waits for its connection to close, not only its client.
