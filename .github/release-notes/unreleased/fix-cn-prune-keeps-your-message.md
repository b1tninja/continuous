## Behaviour changes

- `cn` no longer leaves your latest message out of a request to make it fit the model's context window. When the conversation is too long and removing the newest tool calls is not enough, the request fails with a message that says to run `/compact` or lower `maxTokens`. Before, your message was dropped without a word and the model answered an older turn.

## Fixes

- `cn` says when it left the newest tool calls and their results out of a request to make it fit, and how many.
