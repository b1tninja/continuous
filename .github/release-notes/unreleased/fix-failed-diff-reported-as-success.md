## Fixes

- An edit whose diff stops with an error is no longer reported to the model as a success. The model is told it failed and whether the file is as it was.
- A diff rejected in the editor, in JetBrains or one block at a time in VS Code, is no longer reported to the model as a success.
