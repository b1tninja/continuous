## Fixes

- An agent edit to a permission or policy file that no protected path covers, such as `.continuerules`, now waits for your approval in the editor. It was applied without asking, and also saved when File edits was at Permissive or IDGAF, or the edit tool was set to run on its own. The same applies to every policy file while the check on files that change what runs later is off.
- Auto no longer answers an approval that the lock on policy files, or the check on writes to paths built as a command runs, asked for. It waits for you.
