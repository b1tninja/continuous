## Behaviour changes

- `continuous plan build` now lists every `check:` in the plan, one line each, before it starts, with your home folder and any secrets hidden. In a folder you have not trusted it also asks you to type `run` before it goes on. Without a terminal it stops and tells you to pass `--yes` after you have read the list.
