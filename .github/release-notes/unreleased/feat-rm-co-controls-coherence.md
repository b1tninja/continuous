## Behaviour changes

- In VS Code, the settings `continuous.shareModelsWithVSCode`, `continuous.shareMcpServersWithVSCode`, `continuous.accountsFromVSCode` and `continuous.enableConsole` now apply to you only: a folder's `.vscode/settings.json` can no longer change them.

## Removed

- The VS Code setting `continuous.remoteConfigSyncPeriod` is gone. Nothing synced on a timer, so it did nothing.
