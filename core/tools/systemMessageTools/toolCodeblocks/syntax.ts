/**
 * The spellings the text tool format accepts, besides the documented ones.
 * Models do not always write what the system message shows; each entry here
 * was seen in a live reply.
 */

/**
 * Starts of a call, lower case, with what each is rewritten to before
 * parsing. The first is the documented one.
 *
 * - `tool_name:` with no code fence.
 * - `[TOOL_CALLS]NAME`: Ministral 3 8B on Bedrock (2026-12-20) wrote its
 *   native call marker in place of the fence and the TOOL_NAME line, then
 *   BEGIN_ARG blocks, one marker per call.
 */
export const ACCEPTED_TOOL_CALL_STARTS: [string, string][] = [
  ["```tool\n", "```tool\n"],
  ["tool_name:", "```tool\nTOOL_NAME:"],
  ["[tool_calls]", "```tool\nTOOL_NAME:"],
];

/**
 * The line that starts an argument. BEGIN_ARG is documented; Qwen3 Coder
 * and Nova Lite on Bedrock wrote TOOL_ARG (the word the system message uses
 * in tool definitions) in calls.
 */
export const ARG_START = /(?:begin|tool)_?arg\s*:/i;

/** A line that is only the end tag ends an argument; nothing else does. */
export const ARG_END_LINE = /^\s*end_?arg\s*$/i;

/** Whether a line starts a new call in one of the accepted spellings. */
export function startsToolCall(line: string): boolean {
  const lower = line.trimStart().toLowerCase();
  return ACCEPTED_TOOL_CALL_STARTS.some(([start]) =>
    lower.startsWith(start.trimEnd()),
  );
}
