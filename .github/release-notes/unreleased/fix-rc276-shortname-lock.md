## Fixes

- Windows: a command that names your config folder by a bare 8.3 short name (`Remove-Item CONTIN~1`) is locked again when no folder is open, or when the command could change directory first. A relative short name in a terminal command or an MCP argument is judged by its shape; a full path or a file tool's path is still judged by the file it names.
- The message for a short name no longer says it matches no existing file, which was wrong for network paths and on macOS and Linux.
