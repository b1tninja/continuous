## New

- Opening a search result in History that lies in the hidden part of a long session loads those messages, scrolls to the match and highlights it.
- Find in the chat counts the matches in the hidden messages of a long session without loading them, and takes you back to them one at a time.

## Behaviour changes

- A long compacted session shows one **Load earlier messages** control that says how many messages are hidden, loads them in steps and keeps your place in the chat.

## Fixes

- Forking a long compacted session, or editing one of its earlier messages, no longer saves empty messages in the copy. A save never writes a message that was not loaded, and no longer overwrites turns another window added.
- Deleting the summary of a long session, or rewinding to an earlier message, loads the earlier messages first, so the model is not sent a conversation with gaps. Rules matched by earlier tool results, and the ids `recall` uses, are the same as when the whole session is loaded.
- Opening a damaged session, or one saved by a newer version, says so again. A slow load of a long session no longer times out and starts over.
- A damaged session file is set aside again before a save replaces it.
