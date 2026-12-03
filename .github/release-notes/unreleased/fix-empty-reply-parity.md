## Behaviour changes

- `cn` asks the model once more when it answers a tool result with nothing, as the editors do since 2.38.15. It does not ask again after an output limit or a content filter, and never twice in a row. Loop runs keep their own nudge.

## Fixes

- `cn` says when a turn ended on a reply with nothing in it, with the stop reason, instead of ending silently.
- The chat debug log no longer records a shortened reply cap for a model whose context window is only a guess. Since 2.38.15 the request itself is not shortened, so the log disagreed with what was sent.
