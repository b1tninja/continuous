## New

- `cn` now tells you when the prompt cache missed. The exit summary and `/info` add a line such as "Prompt cache missed once; the last rewrote 12,000 tokens: an MCP server's tools changed", and `cn serve` `GET /state` reports `promptCache.misses` and `promptCache.lastMiss`. The cause is named only when a part of the request's beginning (tools, system prompt, rules, environment) changed; otherwise no cause is shown.
