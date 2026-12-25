## Fixes

- A shortcut or command run while the Continuous view is still opening is no longer lost: the chat takes it once it has loaded. Before, Cmd+I (Ctrl+I) on a view that had not been opened yet could leave the chat in its normal mode, so the edit you typed went to the model as a chat message. In JetBrains the same applies to actions run before the tool window has loaded.
