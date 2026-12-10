## New

- A file the agent reads again while an unchanged copy is still in the conversation comes back as a short note that points at that copy, and a changed file comes back as a diff when that is much shorter. Nothing already sent is rewritten, so the prompt cache holds. Reading the same file again right after a note returns the full text. Replayed over 25 saved sessions this removed about 31% of file-read result tokens. On by default; Settings, "Point to a file already in the chat instead of reading it again", or `CONTINUE_DEDUP_READS=0` in `cn`. The docs page is "Repeated file reads".
- `create_new_file` takes `overwrite` to replace all of an existing file's content.

## Fixes

- `create_new_file` on a file that exists now says how to go on (send it again with `overwrite`, or use find and replace) instead of "Use the edit tool". In saved sessions 70 of 110 such refusals were followed by a terminal command that deleted the file, which skipped the checkpoint a tool write takes.
- An edit call that fails because an argument is missing now shows the tool's parameters and one example in its result, and the broken arguments are not sent back to the model, which tended to repeat them. In `cn`, a missing required argument also lists the tool's parameters.
