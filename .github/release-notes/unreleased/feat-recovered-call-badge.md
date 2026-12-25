## New

- A tool call that was repaired or reinterpreted before it ran is marked "Recovered" on its card, with what changed: a call written as text, another tool's name, arguments that were not valid JSON, or a value read as a different type. The terminal agent prints a line under the call, including when a hook changed its arguments.

## Fixes

- In the editor, a tool call whose arguments were not valid JSON (a trailing comma, for example) was checked with what could be read from them and then run with no arguments. It now runs with the arguments that were checked.
- An object or list sent for a text argument is turned into text before the permission check, so the check judges what the tool gets.
