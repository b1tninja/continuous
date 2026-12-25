## Fixes

- The network-path protection now sees a UNC path written in curly quotes (`Get-Content “\\host\share\f.txt”`), which PowerShell opens like a plainly quoted one, and a path given after an option's equals sign (`--path=\\host\share`). Both ask before the command contacts the other computer.
