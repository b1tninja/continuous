## New

- Copy under a reply now copies it with its formatting, so headings, lists, bold, tables, code blocks and links survive a paste into Word, Outlook, Google Docs or Slack. An app that takes only text gets the Markdown source. The menu beside Copy lists **Copy (default)**, **Copy as Markdown** and **Copy as text**. In JetBrains IDEs the IDE writes the formatted copy.
- Selecting part of a reply and pressing `Ctrl+C` (`Cmd+C` on macOS), or choosing Copy from the context menu, copies the selection with the same formatting, without your editor theme's colours.

## Behaviour changes

- The menu item **Copy as plain text** is now **Copy as text**. It reads the Markdown properly: nested lists keep their indentation, a table becomes tab-separated rows, and raw HTML is left out.
- `Ctrl+C` in the chat no longer replaces the copy with plain text 100 ms later. That rewrite now runs only when the host's own copy did not happen, and in JetBrains IDEs.
- A selection inside a code block still copies only the code, as text, and the **Copy** button on a code block still copies exactly the code.
