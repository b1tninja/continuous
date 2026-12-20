## Fixes

- A project that lives under a folder named `.claude` (or `.vscode`, `.git` and the other config folders) no longer has every edit held for approval: only the config folders inside the workspace you opened count, not the ones above it. A command's own working directory never moves that boundary.
- A `.claude/settings.json`, `agents` or `skills` folder inside a workspace that itself sits under a `.claude` folder is now locked like any other; the first `.claude` on the path used to hide it.
