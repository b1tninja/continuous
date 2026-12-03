## Fixes

- The approval prompt for a folder's MCP server no longer cuts off the variables it asks for when the server has a long command line.
- A server test uses the connection timeout you set, even for `npx`, `uvx`, `pnpx` and `bunx` servers, which waited 90 seconds before.
- Finding a server in a folder now reads a `package.json` or `pyproject.toml` that starts with a byte order mark (Windows PowerShell 5.1 writes one).
- Finding a server in a folder ignores files that are links, and a `bin` that points outside the folder, so nothing from elsewhere reaches the dialog.
- The standard variable list (`mcpEnvPassthrough`) is read only from your own config file, not from an agent file that came with a folder.
- A server's `envFile` error now says whether the path is a folder, is missing or cannot be read.
