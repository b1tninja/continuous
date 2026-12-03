## Fixes

- A deny or ask rule now sees the command inside `Start-Process ... -ArgumentList '...'` (and its aliases `saps` and `start`) and inside `cmd /c start ...`. A rule such as `git push*` used to miss `Start-Process git -ArgumentList 'push --force'`.
- In a remote window (SSH, WSL, dev container), the rule tester, the `/cmd` command, the experimental retrieval tools, the tainted-session check and the Agents window now treat the shell as not known, as the terminal tool already did, instead of using the shell of the machine the editor runs on.
