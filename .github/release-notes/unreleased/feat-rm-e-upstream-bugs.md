## Fixes

- The edit tool no longer replaces a long file with a short snippet. When the model sends changes with no "... existing code ..." placeholder and the text is under half the size of a file of 40 lines or more, the edit is refused with a message and the file is left as it was.
- In `~/.continue/permissions.yaml`, one bad entry no longer discards the whole file. A bad `allow` entry is skipped with a warning that names it. A bad `ask` or `exclude` entry stops a headless start (`cn -p`, `cn serve`) and names the entry, because the guard you wrote would not apply; `--ignore-broken-config` starts anyway.
