## New

- Each MCP server you run on your own computer now has a "Show log" link on its card in the MCP servers tab. It shows what the server has written while it runs, with Refresh and Copy buttons, so you can see why a server misbehaves without restarting it. The log keeps the most recent output of the current run and starts empty again when the server restarts. Secrets are masked before the log reaches the page: values from the server's own environment, passwords in URLs and keys in known formats. Servers reached over the network have no log, because there is no local process to read from.
