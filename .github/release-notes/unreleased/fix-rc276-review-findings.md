## Behaviour changes

- Editors and `cn`: wherever a tool call's arguments are shown (the call's card, approval prompts, `Ctrl+O`, exports, ACP and `serve`), a field is hidden by the last word of its name, whatever its type or depth. `clientSecret`, `refreshToken`, `passphrase`, `Authorization` headers and everything under `credentials` are now hidden; `tokenCount`, `max_tokens` and `sessionId` are shown.
- `cn`: control and bidirectional characters in a call's title, argument list and text preview are written out as `⟦U+…⟧`, so they cannot drive the terminal or reorder what you read.

## Fixes

- Editors: a tool call that waited for an MCP server to reconnect is not sent when the tool came back changed and needs approval. The next request lists it for approval.
- Editors: the "no checkpoint" warning for a file is given once in each chat, not once until the window reloads.
- `cn`: a file replaced by a link after its checkpoint is no longer used to store the link target's contents, and `/rewind` does not write through such a link.
- Editors: the MCP server menu keeps **Reload** while an automatic restart is waiting.
- `cn`: the timer and "esc to interrupt" no longer move sideways as the tok/s rate appears or changes.
