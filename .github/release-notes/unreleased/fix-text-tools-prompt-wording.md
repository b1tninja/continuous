## Fixes

- Models without native tool calling are no longer told they can only call one tool at a time. The instructions now say several calls may be written in one reply, each in its own block, and that a call needing another call's result goes in a later reply.
- Tool definitions in the system message for those models no longer use the call's own keywords (TOOL_NAME, TOOL_ARG, END_ARG). Each is now its name, description and one line per parameter, so models stop copying the definition's spelling into calls. With many tools the instructions are also about a third shorter.
