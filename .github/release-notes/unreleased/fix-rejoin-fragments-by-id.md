## Fixes

- A tool call's argument fragments that arrive after a tool result or reasoning was written into the chat rejoin their call by id, instead of becoming a second call with no name.
- A request sent while the previous one is still streaming is written to the console and the chat debug log.
