## Fixes

- A headless run (`continuous -p`) whose model ended by writing a tool call as text, so that nothing ran, no longer exits 0 as a success. It says so on stderr and exits with code 5. When the model made the call after being asked once, stderr now says that too.
- In the extension, a reply that ended the turn as a tool call written as text now says under it that nothing ran.
- A tool call written as text is now noticed when it was cut off right after the function name, and when an announced next step had just been answered with its own reminder. A call naming a tool that was not offered is no longer counted because its arguments mention one that was.
