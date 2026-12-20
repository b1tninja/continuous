## Fixes

- `continuous plan build` no longer calls a ready plan a draft (or a finished one buildable) when the project folder is reached through a link, such as a macOS temporary folder or a Windows junction.
- `continuous reset` now refuses a folder inside `~/.continue` even when that folder does not exist yet and the home folder is reached through a link.
