## Fixes

- **A workspace folder that no longer exists no longer breaks the config.** If a folder in your workspace was moved or deleted, loading rules failed with `ENOENT: no such file or directory, scandir` and the chat could stop loading. A folder that cannot be listed is now treated as empty.
