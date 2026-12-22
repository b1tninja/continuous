/**
 * How an earlier call to a tool this request does not offer is written into
 * the history (Bedrock needs a `toolConfig` entry for every `toolUse` block,
 * so such a call goes in as text).
 *
 * It used to be a template, "Assistant tool call: / Tool name: / Tool Call ID:
 * / Arguments:", and a model that saw its own earlier calls that way wrote its
 * next calls the same way as text, with invented ids, instead of calling a tool.
 * A past-tense note, with no id, gives it nothing to continue.
 */
export function unofferedToolCallNote(
  name: string,
  args: string | undefined,
): string {
  const given = (args ?? "").trim();
  const shown = given && given !== "{}" ? ` with ${given}` : "";
  return `(Earlier in this conversation you called the tool "${name}"${shown}. That tool is not offered in this request, so it cannot be called now. A tool call is never written as text.)`;
}
