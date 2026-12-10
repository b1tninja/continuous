## New

- When a local server has no room for a conversation to grow (an error such as "the KV pool had no room for this conversation to grow"), the chat and `cn` now remember the size it failed at for that model on that server, compact the conversation and send the request again once. From then on compaction plans for that size less 10%, for 7 days, if it is smaller than the model's window. It shows under Models → Configure → Context & cost and in `continuous facts`; **Clear** or `continuous facts --model <name> --clear-capacity` forgets it.
- Request failures are saved with the session (`requestFailures`: time, model, kind, sizes and what was done, never the message), so a failure can be looked into after the window closed.

## Fixes

- Session titles from a thinking model on a local server were its reasoning ("The user wants a title. The chat content: ..."). The reasoning is no longer part of a reply's text, the title request asks for no reasoning, and a reply that is only reasoning gives no title, so the first message names the session. Compaction summaries no longer include the model's reasoning either.
