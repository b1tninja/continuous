## Fixes

- The "Current File" context item no longer sends the contents of a file whose name marks it as holding secrets (`.env` files, private keys, `credentials.json`, the files in `.ssh` and `.aws`). The model is told the file is open and that its contents are not shared.
