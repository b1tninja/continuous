## New

- MCP servers that need a confirmation form before a write, such as Google Docs, can now ask you in `cn`: it shows who is asking, lets you answer each field or decline, and checks your answer against the server's schema before sending it. `cn -p`, `cn serve` and link-based (url mode) requests are declined, and the VS Code and JetBrains extensions do not show these forms yet, so they decline them.
