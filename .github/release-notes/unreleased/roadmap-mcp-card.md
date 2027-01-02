## New

- **Copy as JSON** in an MCP server's menu in Settings copies the server's definition in the common `mcpServers` format. Credentials are replaced by `${NAME}` variables, and pasting the copy into the **Add MCP server** dialog asks for each one.
- Each connected MCP server in Settings shows how many of its tools are on, about how many tokens they add to every request and what share of the context window that is. Above 2,000 tokens a note names the heaviest tools.
- **Move to secrets…** in an MCP server's menu moves credentials written in plain text in its config file, including keys in a URL and passwords in connection strings, to secure storage after you confirm the list of keys. A move that fails leaves nothing behind in storage.

## Fixes

- Every item in an MCP server's menu in Settings can now be chosen with the keyboard.
- A server whose URL holds a `${{ secrets.NAME }}` reference can be tested and saved in the **Edit MCP server** dialog.
- Pasting a header such as `Authorization: Bearer ${TOKEN}` keeps `Bearer` in front of the value you enter.
- A hidden argument you enter again when copying a read-only MCP server is stored as a secret.
