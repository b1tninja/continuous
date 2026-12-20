## Behaviour changes

- When a model calls a tool name that does not exist and more tools are on offer than the result lists (40), the result now lists the closest names first ("The closest names are: read_file, ...") before the others, so a near miss such as `Read` or `ghidra_decompile` shows the few tools it was probably meant to be instead of the first 40 in request order.

## Fixes

- A streamed tool call no longer splits into two calls, the real one without its arguments and one with no name answered "There is no tool named .". The IDE and `cn` now merge a fragment that carries no name into the call it continues: when the first delta had no index and later ones do, when the id arrives after the first delta, when a server sends a new id on every delta, and when reasoning arrives in the middle of a call.
- In the IDE, parallel tool calls from Gemini, whose stream gives every call the same index, are no longer merged into the first call and lost.
- A stray tool-call delta with no name and no arguments is dropped before the turn's tools run: it gets no result, is not counted as a failed call, and is not kept in the history. A reply whose only call was such a delta ends like a reply with no tool call.
- A tool call that arrives with arguments but no name is answered with what came (the argument keys, never their values) and what to send instead, rather than "There is no tool named ." followed by a list of tools. In `cn` such a call used to disappear without a result.
