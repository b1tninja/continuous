## Fixes

- Amazon Nova Lite on Bedrock (and the other Nova 1 models, which get the same order) no longer end a turn with no answer after you steer or stop a tool call: the message you typed now goes ahead of the tool results in the request. Nova Lite ended its turn with one line of reasoning and nothing else in 4 of 10 requests for a steer and 5 of 10 with a stopped call; with this order it did so in 0 of 25.
- A reply with no text and no tool call is asked for once more, as before after a tool result, now also after a message you steered with, in the editors and in the CLI. The notice that the model returned nothing has a Retry button for the cases where asking again can help.
