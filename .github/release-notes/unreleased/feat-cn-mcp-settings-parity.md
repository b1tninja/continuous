## Behaviour changes

- `cn` now stops waiting for an MCP server that does not connect: after `connectionTimeout` (20 seconds when the server does not set it) the server is shown as failed and `cn` carries on, instead of the whole start-up waiting for it.
- A single MCP tool call in `cn` now ends after `toolTimeout`, or after `connectionTimeout` when only that is set, as in the editor; with neither set the limit is 60 seconds.

## Fixes

- `cn` picks up an MCP server's changed tool or prompt list when the server announces it, so the new tools are offered on the next request without restarting `cn`.
