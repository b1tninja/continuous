## Fixes

- Importing an MCP server whose address carries a user name, with or without a password, no longer writes it to config.yaml: the server is not imported and says what to change.
- A `${{ secrets.NAME }}` written in the other tool's file that names a credential of this computer, in a remote server's address or headers, now stops the import of that server, from every source.
