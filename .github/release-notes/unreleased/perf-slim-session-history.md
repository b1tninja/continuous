## Behaviour changes

- A loaded session takes less memory, and new saves are smaller. Measured on the two largest real sessions (52 and 42 MB on disk): 40% less memory once loaded (57 to 33 MB, and 40 to 25 MB). Finished tool calls no longer keep a full copy of their tool definition (the model-facing description, parameters and system-message text, which the chat never shows), and a request's saved `completion` text is dropped. It was a second, garbled copy of the streamed chunks. The conversation, tool outputs, arguments and the details a tool card shows are unchanged. A session saved earlier is slimmed as it loads; its file on disk keeps the old lines and only new saves are slim.

## Fixes

- Loading a saved session no longer decodes its log a second time.
