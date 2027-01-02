## New

- When an agent pauses because the conversation could not be compacted, the notice offers **Retry compaction** (or **Compact and continue**), **Clear old tool results** and **Continue without compacting**. Each one sends the request that was held back.
- A failed summary request in an agent loop is tried once more, with a smaller request when the first one was too long or came back empty.

## Behaviour changes

- Compaction that comes due while a background summary is being made waits for that summary. **Compact now** does the same.
- After an automatic compaction, Continuous checks that enough room was freed and compacts once more if needed. The agent pauses when the context keeps filling up again right after compacting.
- The notice for a compaction that could not make room says what happened, at what share of the window compaction is due, and what to do. It points to the context length setting only when that can help.
- **Continue anyway** holds until the conversation is next compacted.
- **Compact now** discards its summary when the messages it summarised were edited meanwhile.

## Fixes

- A finished compaction summary is no longer discarded with "the conversation changed while the summary was made" when only the token count, the context length or later messages changed. This happened on every try when the server counted fewer tokens than the estimate.
- A background summary in an agent loop is no longer thrown away when a background command reports or a key is pressed.
- A large tool result that arrived after the last request now counts toward the size that triggers compaction, and a subagent's requests no longer replace the chat's count.
- The first request is quoted again in every summary, including those from **Compact now** and later compactions.
- Two chats compacting at the same time each show their own failure.
