## Fixes

- In the terminal agent, Loop mode's parallel items now run in the same kind of worktree the editor uses: a `continued/loop-<plan>-<item>` branch cut from your current state, removed when the item ends. A change is refused, not merged, when it touches a file you or an earlier item of the same wave changed, and it now works when `cn` is started in a subfolder of the repository.
- In the terminal agent, an approval you gave to one parallel item is no longer reused by the next item.
- In JetBrains, the model catalog, model retirement notices, local model detection, the audit inbox and the other recent panels now reach core; their messages were not forwarded before.
