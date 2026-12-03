## Behaviour changes

- A rule on `effect:exec` now also matches commands that only run another program: `wsl`, `timeout`, `nohup`, `nice`, `ionice`, `stdbuf`, `setsid`, `watch`, `doas` and `runas`. An ask rule on `effect:exec` therefore asks for `timeout 5 ls`.
