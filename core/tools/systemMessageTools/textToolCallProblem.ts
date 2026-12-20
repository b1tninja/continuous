/**
 * A tool call written in the text format (tools described in the system
 * message) that could not be read: a value with no parameter name that fits
 * none, lines that are not arguments, no tool name. The parser still emits
 * the call, so the person sees it and the model gets an answer, but with its
 * arguments replaced by this one key, whose value says what was wrong and
 * what to write instead. The IDE answers such a call with that text and does
 * not run it (gui/src/redux/thunks/refuseUnreadableTextToolCalls.ts).
 *
 * Before this, the parser threw ("Invalid tool name"), which ended the reply
 * with an error the model never saw, or emitted the call with no arguments,
 * which then ran.
 */
export const TEXT_TOOL_CALL_PROBLEM_KEY = "__continue_unreadable_tool_call";

/**
 * What was wrong with a text tool call, or undefined for a call that was
 * read. `args` is the call's arguments, as an object or as JSON text.
 */
export function textToolCallProblem(args: unknown): string | undefined {
  let value = args;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const problem = (value as Record<string, unknown>)[
    TEXT_TOOL_CALL_PROBLEM_KEY
  ];
  return typeof problem === "string" ? problem : undefined;
}
