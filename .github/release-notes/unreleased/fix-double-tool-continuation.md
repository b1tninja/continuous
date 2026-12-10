## Fixes

- A failed edit no longer starts a second agent loop. Its failure was reported twice, and the chat then sent every request twice, so replies came out doubled and tool calls arrived broken ("arguments arrived incomplete").
- Editing a file with a local model no longer stops at about 1,500 tokens with "Token limit reached". The apply step assumed a 4,096 limit the server was never sent, and counted each streamed piece on its own. With no limit set it now allows a quarter of the context window, up to 131,072.
