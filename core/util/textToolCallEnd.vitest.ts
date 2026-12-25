import { describe, expect, it } from "vitest";
import { endsInTextToolCall, isLeakedToolCall } from "./toolDialectLeak.js";

/** A whole headless reply seen from Qwen3 Coder 30B on Bedrock (release test). */
export const QWEN_REPLY = `I need to use the correct tool call format. Let me read the file first to see its contents.

<function=Read>
<parameter=filepath>
notes.txt
</parameter>
</function>
</tool_call>`;

const CALL = QWEN_REPLY.slice(QWEN_REPLY.indexOf("<function="));
const knownTools = ["Read", "Write"];
const ends = (content: string) => endsInTextToolCall({ content, knownTools });
const leaked = (content: string) => isLeakedToolCall({ content, knownTools });

describe("a reply that ends in a tool call written as text", () => {
  it.each([
    ["the reply seen", QWEN_REPLY],
    ["with the opening wrapper", `<tool_call>\n${CALL}`],
    ["without any wrapper", CALL.replace("\n</tool_call>", "")],
    ["cut off inside a value", "<function=Read>\n<parameter=filepath>\nnot"],
    [
      "cut off after the function tag",
      "Reading it.\n\n<tool_call>\n<function=Read>",
    ],
    [
      "without closing tags",
      "<function=Read>\n<parameter=filepath>\nnotes.txt",
    ],
    ["several calls", `${CALL}\n<tool_call>\n${CALL}`],
    [
      "a value over several lines that quotes a closing tag",
      "<function=Write>\n<parameter=path>\na.md\n</parameter>\n<parameter=content>\none\n</parameter> is a tag\ntwo\n</parameter>\n</function>",
    ],
    [
      "a second call cut off after a finished one",
      `${CALL}\n<function=Write>\n<parameter=content>\nhello`,
    ],
  ])("%s", (_name, content) => {
    expect(leaked(content)).toBe(true);
    expect(ends(content)).toBe(true);
  });

  it.each([
    [
      "a call followed by an answer",
      `${CALL}\n\nThat is how the file writes it, so nothing is wrong.`,
    ],
    ["a fenced example", "The form is:\n\n```xml\n" + CALL + "\n```"],
    ["inline code", "Write `<function=Read>` to read."],
    ["reasoning only", `<think>\n${CALL}\n</think>\nDone.`],
    ["a report", "I read notes.txt."],
    [
      "a tool that was not offered, naming an offered one in a value",
      "<function=Delete>\n<parameter=why>\nRead\n</parameter>\n</function>",
    ],
  ])("is not %s", (_name, content) => {
    expect(ends(content)).toBe(false);
  });

  it("is not nudged for a tool that was not offered", () => {
    expect(
      leaked(
        "<function=Delete>\n<parameter=why>\nRead\n</parameter>\n</function>",
      ),
    ).toBe(false);
  });

  it("is nothing when no tool was offered, or the reply made a real call", () => {
    expect(endsInTextToolCall({ content: CALL, knownTools: [] })).toBe(false);
    expect(
      endsInTextToolCall({
        content: CALL,
        knownTools,
        toolCalls: [{ name: "Read", arguments: "{}" }],
      }),
    ).toBe(false);
  });
});
