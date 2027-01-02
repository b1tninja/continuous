## Fixes

- The audit trail now records how edits, subagents, task list updates, plans and Loop tool calls ended in the editor. A failure keeps its first error line and a fixed error type such as `not-found`, a cancelled call or rejected diff is marked cancelled, and a subagent's outcome gives its status and number of tool calls.
- Calls to those tools that fail before they are approved, such as an `old_string` that is not in the file or arguments that are not valid JSON, are recorded in the audit trail, so stuck detection can see a call that keeps failing.
- Credentials in the error line of an audit outcome are masked before numbers in it are replaced. API keys and tokens that contain digits could get past the masking before.
- Subagents started together can list and message each other again. `list_sessions` and `send_message` were refused as unknown tools.
- **Restore to here** says why each file cannot be restored, including the error when a file could not be read. When no file can be restored, the dialog says so up front.
- One file that cannot be read no longer stops **Restore to here** from opening. That file is left as it is and its copy is kept for another try.
- A checkpoint no longer stores an empty copy when the editor returns no text for a file that has content.
