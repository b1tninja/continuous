## Fixes

- In the terminal agent, a model that goes silent while the history is being compacted before your message no longer drops the message or leaves the screen on "compacting": a warning says what happened and the message is sent without compaction.
- Stop now also ends a compaction that runs in the middle of a turn, and a stopped compaction changes nothing.
- On Windows, Stop now works when `taskkill` fails, which it does on a busy machine where Windows answers "Call cancelled": the terminal agent finds what the command started without it and ends each process. A command that had ended by then is no longer reported as possibly still running.
- Stop no longer signals an unrelated process that was given the process id of one that had just ended (Linux and macOS).
- Pressing Ctrl+B when no more background jobs are allowed now says why the command was not moved.
