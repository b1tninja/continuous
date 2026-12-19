## New

{/* The activity line: gui/src/util/streamActivity.ts */}

- The "Generating" line beside Stop now says what the agent is doing: waiting for the first token (with the seconds), thinking, writing a reply (with the characters so far), writing a tool call (its name, the file or command, and the lines so far), running a tool (its name and how long it has run, or how long `read_command_output` may wait), checking tool calls before they run, or compacting the conversation. Every number is measured. After 15 seconds with nothing arriving, a short note says so; with Ollama and Gemini, which send a tool call only when it is complete, it says the model may be writing one.
- A tool call shows its target and size while its arguments arrive, and a running tool call shows how long it has run.

## Fixes

- A long tool call, such as a large new file, no longer redraws its whole contents on every token: the card updates a few times a second while it streams. Stop keeps its place beside the line, which truncates instead of wrapping.
- With reduced motion on, the dots after the line stay visible instead of disappearing.
