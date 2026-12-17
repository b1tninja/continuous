## New

- In VS Code, an MCP server's question (a confirmation or a form, such as the one Google Docs asks before it writes) is now asked with the editor's own controls: a modal dialog that names the server from your configuration and shows what the server says as its words, then one quick pick or input box for each field. Nothing a model, a tool result or a web page wrote can answer it or click it. A password, token or key field is masked.
- A server that sends you to a web page (url mode) is now shown in a modal with the page's host and full address, and the page opens in your browser only after you press **Open in browser**. Only `https` addresses and `http` addresses to this machine are opened, never one with a user name or password in it. In a remote window, an address on this machine goes through the editor's port forwarding. The extension declares this capability only in VS Code.

## Behaviour changes

- If a server gives up while a question is open, the prompts after it are not shown and nothing is opened. A dialog already on screen stays until you close it, because the editor cannot close it from code. A question nobody answers in 10 minutes is cancelled.
- At the Delegate level a url-mode request is still declined, and `cn` and the JetBrains chat still decline it at every level.
