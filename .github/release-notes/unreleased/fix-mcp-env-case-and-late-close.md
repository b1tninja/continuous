## Fixes

- On Windows, a local MCP server no longer gets the same environment variable twice under different capitalisations, such as `HTTPS_PROXY` and `https_proxy`. The spelling you chose is the one it receives, and a certificate variable you set is no longer added a second time.
- A local MCP server that you refresh is no longer shown as "The server stopped." when the previous copy of it finishes shutting down a moment after the new one has started.
