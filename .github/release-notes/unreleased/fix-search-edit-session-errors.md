## Fixes

- `grep_search` and `file_glob_search` no longer fail with "invalid regex pattern" or "Process exited with code 2" in a folder that lacks one of `.continuousignore`, `.continueignore` or `.gitignore`. Only the ignore files that exist are passed to ripgrep, matches found before an unreadable file are kept, and an error now carries ripgrep's own first line. The regex advice appears only when ripgrep says the pattern is wrong.
- A `multi_edit` entry that replaces a text with itself is skipped, and said so, instead of refusing every real edit in the same call. A call made only of such entries is still refused.
- An edit to a file that has just been opened uses the editor VS Code returned for it, and looks once more after a moment, instead of failing with "No editor could be opened for the file" when the list of visible editors lagged.
- A diff apply whose editor VS Code has dropped ("Illegal argument: TextEditor(...)": the tab was closed or moved mid-edit) is tried once more on the live editor.
