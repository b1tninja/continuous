## New

- `cn`: `/mcp log <server> [lines]` prints the end of what a local MCP server wrote to its error output, with secrets masked. **Show log** on the server's page in `/mcp` shows it there too.
- `cn`: when an MCP tool result is longer than 30,000 characters, the full result is saved to a file with secrets masked, and the model can read the rest in pages with `Recall`.

## Behaviour changes

- Remote MCP servers on revision 2026-07-28 have their tools listed again once the list's `ttlMs` has expired, or after the server rejects a call as an unknown tool or invalid parameters. This happens when a turn starts or before a call, at most once a minute. A changed tool waits for approval as usual.
- When structured content from an MCP tool does not match the tool's `outputSchema`, the result is passed on with a notice that says what does not match. Before, such a call failed on most servers although the tool had run, and was not checked on 2026-07-28 servers or for tools on earlier pages of a paged list. A result without structured content no longer fails.
- Hidden characters, control characters and terminal escape codes are removed from the error text of MCP tools. A long error keeps its start and its end.

## Fixes

- On Windows, a local MCP server keeps the `NODE_OPTIONS` you set for it when the name is spelled in another case, such as `node_options`. The same holds for `TEMP` and the other system variables, and in `cn` for any variable a server sets over an inherited one.
- On Windows, stopping an MCP server started through `npx` or another `.cmd` launcher also stops the server behind it when that server does not exit by itself. `cn` does the same when it exits.
- Reconnecting to a local MCP server right after it was stopped, refreshed twice, or refused the connection no longer fails with "Already connected to a transport".
- One unreadable `outputSchema` no longer prevents an MCP server's tools from being listed.
