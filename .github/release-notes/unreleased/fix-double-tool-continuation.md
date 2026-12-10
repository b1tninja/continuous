## Fixes

- A failed edit no longer starts a second agent loop. Its failure was reported twice, and the chat then sent every request twice, so replies came out doubled and tool calls arrived broken ("arguments arrived incomplete").
