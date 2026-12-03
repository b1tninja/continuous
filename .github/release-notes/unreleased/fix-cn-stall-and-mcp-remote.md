## Fixes

- `cn` no longer waits without limit on a model that has stopped sending. When the reply is silent for 2 minutes (10 minutes before it starts; 5 and 30 minutes for a server on your machine or local network), `cn` ends the request, keeps the text that arrived, and says so once. Send "continue" to ask again. These are the limits the editor already uses. `CONTINUE_STREAM_STALL_SECONDS=0` turns the limit off, and a number sets it in seconds.
