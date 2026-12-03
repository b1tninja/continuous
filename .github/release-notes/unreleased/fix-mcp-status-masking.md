## Fixes

- The MCP servers tab no longer receives a token passed on a server's command line (such as `--token abc`) or a key in its address (such as `?api_key=...`). They show as hidden. The error and info text shown for a server is scrubbed of keys the same way.
- "Copy to..." for a server this page cannot write no longer fills in a hidden argument or key. They start empty and the form asks you to enter them again.
- "Copy to..." no longer saves an empty value for a variable or header copied from another server. The form (and Test) asks you to fill in each one, on Add and on Edit.
- Signing in to a remote server whose address has a key in it still uses the real address.
