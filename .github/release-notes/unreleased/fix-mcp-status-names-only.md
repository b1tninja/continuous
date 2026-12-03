## Fixes

- The MCP servers page no longer receives the values of a server's environment variables or request headers, only their names. A value can be a secret whatever it is called, and the page has no need for it.
- "Copy to…" on an MCP server defined somewhere this page cannot write (another tool's JSON file, or the selected assistant) now starts the copy with the server's variable and header names and empty values. Fill them in before saving. Copying a server saved by this page still carries its secrets over without showing them.
