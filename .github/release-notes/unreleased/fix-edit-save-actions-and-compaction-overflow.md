## Behaviour changes

- Thinking stays open for a reading time after the answer starts, instead of folding at once: at least 5 seconds, longer for a long thought (about 60 ms a word, up to 20 seconds). It does not fold while the pointer is over it, a thought you opened or closed by hand stays as you left it, and `ui.keepThinkingExpanded` still keeps it open.
- When the editor's save actions (organize imports, format on save) remove a line an edit added, such as an import nothing uses yet, the result now says which lines are gone and why. Before, it said the edit succeeded.

## Fixes

- Edits to a file are no longer refused with "the file changed since it was read" when something moved the document's version without changing its text (a formatter or save action that changed nothing, an undo and redo). The check now compares the text; typing in the file still stops the edit.
- The edit result is read after the save finishes, so it shows what organize imports and format on save did. Files open in a background tab are saved too.
- Compact no longer fails on "prompt is too long: 1000003 tokens > 1000000 maximum". A summary request the provider refuses as too long is built again to a smaller size, up to 3 times, in the editor and in `cn`, and the refusal corrects the token estimate for that model.
