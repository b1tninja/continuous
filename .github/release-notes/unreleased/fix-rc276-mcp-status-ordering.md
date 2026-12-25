## Fixes

- An MCP server's card now shows why a connect failed, reads "now" while an automatic try is running, and shows the notice when the tries are used up.
- An MCP server that is started again after its tools left the model's list now gets them back without a Reload.
- A config reload that is running while an MCP server changes state no longer puts the older state back on its card.
- Windows, terminal agent: a name in `mcpEnvPassthrough` reaches local servers whatever case it is written in.
