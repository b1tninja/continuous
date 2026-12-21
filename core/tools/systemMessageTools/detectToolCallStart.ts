import { SystemMessageToolsFramework } from "./types";

export function detectToolCallStart(
  buffer: string,
  toolCallFramework: SystemMessageToolsFramework,
) {
  const starts = toolCallFramework.acceptedToolCallStarts;
  let modifiedBuffer = buffer;
  let isInToolCall = false;
  let isInPartialStart = false;
  let isAlternateStart = false;
  const lowerCaseBuffer = buffer.toLowerCase();
  for (let i = 0; i < starts.length; i++) {
    const [start, replacement] = starts[i];
    if (lowerCaseBuffer.startsWith(start)) {
      // for non-standard cases like no ```tool codeblock, etc, replace before
      // adding to buffer, case insensitive. Replaced by position: a start
      // such as `[tool_calls]` is not a regular expression.
      if (i !== 0) {
        modifiedBuffer = replacement + buffer.slice(start.length);
        isAlternateStart = true;
      }
      isInToolCall = true;
      break;
    } else if (start.startsWith(lowerCaseBuffer)) {
      isInPartialStart = true;
    }
  }
  return {
    isInToolCall,
    isInPartialStart,
    modifiedBuffer,
    /** Started in a spelling other than the first (no code fence). */
    isAlternateStart,
  };
}
