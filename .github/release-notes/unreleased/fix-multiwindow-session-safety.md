## Behaviour changes

- A chat saved as an append-only log stays one: the terminal agent resumes and saves an IDE chat in its `.jsonl` format, and turning "Save chats as an append-only log" off applies to new chats only. Before, the first save from the terminal agent replaced the log with a `.json` and deleted its stored tool outputs.
- Deleting a chat permanently, and **Clear sessions**, leave alone the chats another running window or terminal agent has open.

## Fixes

- The same chat open in two windows (or a window and the terminal agent) no longer loses turns: each save appends under a short lock and never writes over the other window's changes. When both windows added turns, the second window's version is saved as a new chat titled "(copy)" and the window says so.
- Renaming a chat in one window is no longer undone by the other window's next save.
- Loading a chat no longer cuts a line another window is still writing.
- `index/globalContext.json` (selected models, MCP sign-ins, shared settings) is no longer emptied when several windows change it at once; a file that cannot be read is kept as `globalContext.json.corrupt-<time>` instead of being deleted.
