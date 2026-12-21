## Fixes

- A search (`grep_search`, file search) no longer fails with "spawn ... ENOENT" naming the ripgrep program when one of the workspace folders no longer exists (a removed worktree, a disconnected drive). Folders that exist are searched, and the message names a missing folder when none can be.
