## Behaviour changes

- `cn` no longer scans the working folder when it starts. The file list for `@` is built the first time you use `@`, so headless runs and short commands start faster.

## Fixes

- `cn` no longer waits indefinitely on a git that hangs while it reads the repository status for the first request.
