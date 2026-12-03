## Behaviour changes

- `cn` now fits the `maxTokens` you configure before it sends a request, the way the IDE does. A cap above the model's published output limit is lowered to that limit instead of getting the request refused, and a cap larger than the room the conversation leaves in the context window is lowered to that room. The number sent is always a whole number. If you configure no `maxTokens`, `cn` still sends none, and if your model config gives no context window, `cn` keeps your cap as it is.

## Fixes

- When a tool call is cut off at the output limit, the message now names the limit that was actually sent, not the one in your config, and says nothing about a number when none was sent.
