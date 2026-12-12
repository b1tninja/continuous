## Fixes

- An MCP server that is connected but whose tools are not approved yet no longer shows a green "Active" dot. Its card now shows a yellow dot and "Connected: 12 tools waiting for your approval" (the real count), and **Approve all** is next to that text at the top of the card instead of far down it. In `cn`, `/mcp` marks such a server yellow with the same count. The add-server form's test result and its save message now say that the tools are not offered to the model until you approve them.
