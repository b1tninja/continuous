## Behaviour changes

- Compaction summarises everything since the system prompt or the previous summary, deduplicated first: a file read many times is kept at its latest read, a rewritten file at its latest version, and identical tool outputs and attachments once, each earlier copy replaced by a note that points at the kept one. The summary has fixed sections (goals, topics, decisions, files, commands, open items), must include every topic, and carries the previous summary forward instead of dropping "outdated" items. Turns too large for one request are summarised in parts and merged rather than dropped. The summary request starts with the system message and tools, which a prompt cache already holds, and then reads the older turns once; on a local server that is a few minutes for several hundred thousand tokens.
- Each summary ends with a Compaction record: how many messages, how many parts, and what was deduplicated. It is shown under Conversation Summary.
- `cn` compacts the same way, and no longer drops the newest turns to make the summary request fit.

## Fixes

- A compaction summary no longer contains the model's reasoning, and is no longer cut off at the chat's reply limit: reasoning is turned off for the summary request and the reply limit grows with what is summarised. Saved summaries in long sessions often began with several thousand characters of planning and ended mid-sentence, losing their last sections.
