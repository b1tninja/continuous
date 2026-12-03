## Fixes

- An MCP server that stops after it connected is now shown as failed, with "The server stopped." and the last lines it wrote. Before, it stayed marked as active and its tools failed one call at a time. It is not restarted on its own: use Refresh.
- A local MCP server that does not answer within the connection timeout is stopped. Before, its process was left running after the "Connection timed out" message.
- Pressing Refresh, signing in or saving the config while a server is still connecting no longer lets the earlier attempt overwrite the newer one. A server could end up shown as failed, or as active, with the result of an attempt that had already been replaced.
- A server that answers after its connection timed out stays marked as failed, instead of turning active with the timeout message still on it.
- Turning off a server that is still connecting now works; before, it could come back as active.
- Closing the editor waits for local MCP servers to stop, for at most five seconds each.
- Editing the file named by a local server's `envFile` restarts that server the next time the config loads. Before, only a change of the path did.
- The settings page is no longer sent a server's API key, its OAuth client secret, or its proxy and client-certificate settings, none of which it shows.
- `cn`: what a local MCP server writes to stderr is kept to its first and last few thousand characters, and credentials in it are masked, including the values the server was started with.
