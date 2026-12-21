## Behaviour changes

- Stop while a tool is running now asks what to do: **Stop and end it** (the reply stops and the running tools end), **Stop reply, let it finish** (the reply stops and the tools carry on; their results go with your next message), or **Keep going**. A click on Stop with only a reply streaming still stops at once.

## Fixes

- Stop now ends every running tool call, not only terminal commands. Before, a long search or a slow MCP call stayed on "running" after Stop. MCP calls are aborted; other tools finish in the background and their late result is ignored.
