## Fixes

- An MCP call now asks about a path outside the workspace wherever it sits in the arguments. A path nested more than four objects or arrays deep, or placed after 64 other paths, was not looked at, so the call ran without asking at every permission level.
- A path in an object inside an array under a path-like name (`files: [{ path: ... }]`), and one the tool's schema marks as a path inside an array of objects, is now checked as well.
- An MCP call with more arguments than are checked (over a million values, or over 2,000 different paths) is treated like one that names a path outside the workspace: it asks, and the message says that not all of the arguments were examined.
