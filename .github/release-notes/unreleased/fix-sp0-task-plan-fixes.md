## Fixes

- The task list no longer loses an item's check command, files, model, budget or ordering ("after") when the agent sends the whole list back. The agent's tool has no fields for them, so they were dropped on every update.
- Ticking, starting, editing or deleting a to-do in the task list panel no longer re-points the "after" links of the other to-dos when the to-do numbers are not 1, 2, 3 in order (after a delete or a reorder).
