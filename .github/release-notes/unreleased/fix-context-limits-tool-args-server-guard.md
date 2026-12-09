## New

- The agent's terminal tool, in the extension and in `cn`, no longer runs a command that would stop the local server of the model it is running on (for example `Get-Process python | Stop-Process` when that server is Python). This holds at every permission level.

## Behaviour changes

- A past tool call whose arguments are not valid JSON is now sent with a `_parse_error` note instead of `{}`, and a `[tool-args-parse-error]` warning is logged once per call, both when the reply arrives (with why it stopped) and when it is sent again.

## Fixes

- A `maxTokens` larger than the context window no longer makes `cn` stop with "max_tokens is larger than context_length", no longer marks every `@` item as too big, and is reported in one warning that names the models instead of showing a negative number for each.
- `cn` now reads a model's top-level `contextLength`.
