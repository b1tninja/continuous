## Fixes

- **Copy as patch** on an `edit_existing_file` card appears once the diff is accepted, so the patch no longer keeps removed lines or, in JetBrains, replaces the file with "not implemented".
- A patch of a file that `edit_existing_file` created is a new-file patch that `git apply` accepts.
- **Copy as patch** in JetBrains names the file from the repository root instead of copying nothing or naming it from the workspace folder.
- **Open in editor** works for a code block tagged `constructor` or `__proto__`.
