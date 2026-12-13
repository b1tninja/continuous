## New

- Each message, reply and tool call in the chat shows the time it happened, with the full date on hover; a tool call also shows how long it ran. The times are saved with the session and never sent to the model. **Show Message Times** in Settings > User (on by default) hides them. Sessions saved before this show no times. (#1075)

## Fixes

- The Thinking menu's level now reaches a local server that takes one: Low, Medium and High are sent as `reasoning_effort` to Strata, and to a llama.cpp server whose template lists its levels (the nearest listed level when the exact one is not). Before, only Off was sent, so a model written into the config by hand thought at the same level whatever was chosen. Hosted providers are sent what they were before. (#1049)
- A local model with no thinking controls is no longer told to stop thinking (`enable_thinking: false`) in chat, so a thinking model that Continuous does not recognise shows its thinking again. (#1072)
- A reply whose `<think>` the chat template opened in the prompt, so only `</think>` arrives, shows its thinking in the thinking block instead of as the start of the answer. (#1072)
- With **Format Markdown** off, a reply's `<think>` thinking is shown instead of hidden. (#1072)
