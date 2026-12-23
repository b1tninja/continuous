import { describe, expect, it } from "vitest";

import { unofferedToolCallNote } from "./unofferedToolCall";

describe("unofferedToolCallNote", () => {
  it("names the tool and the arguments, in the past tense", () => {
    const note = unofferedToolCallNote(
      "datadog_search_datadog_logs",
      '{"query":"service:web"}',
    );
    expect(note).toContain('called the tool "datadog_search_datadog_logs"');
    expect(note).toContain('with {"query":"service:web"}');
    expect(note).toContain("not offered in this request");
  });

  it("leaves out arguments that are missing, blank or empty", () => {
    for (const args of [undefined, "", "  ", "{}"]) {
      expect(unofferedToolCallNote("list", args)).not.toContain(" with ");
    }
  });

  it("is not a template a model can copy: no label lines and no id", () => {
    const note = unofferedToolCallNote("run", '{"a":1}');
    expect(note).not.toMatch(
      /^(Assistant tool call|Tool name|Tool Call ID|Arguments):/im,
    );
    expect(note.split("\n")).toHaveLength(1);
    expect(note.startsWith("(")).toBe(true);
  });
});
