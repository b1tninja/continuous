## New

- `cn`: set `CONTINUE_TASK_LIST_FROM_START=1` to offer the task list tool from the first agent request instead of only after a plan leaves a list. The tool list then stays the same for the whole conversation, so the cached prompt is not rebuilt when the list first appears. Off by default.
