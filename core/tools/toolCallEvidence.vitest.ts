import { describe, expect, it } from "vitest";
import {
  buildToolCallEvidence,
  formatToolCallEvidence,
  isTextFormatParseError,
  ToolCallDeltaRecorder,
} from "./toolCallEvidence";

const SECRET = "SENTINEL-ARGUMENT-VALUE";
const SECRET_ID = "SENTINEL-CALL-ID";

describe("ToolCallDeltaRecorder", () => {
  it("records which parts each delta carried, and an id only as same or first", () => {
    const r = new ToolCallDeltaRecorder();
    r.noteDelta({ id: SECRET_ID, function: { name: "read_file" } });
    r.noteThinking();
    r.noteDelta({ index: 0, function: { arguments: `{"a":"${SECRET}"}` } });
    r.noteDelta({ id: SECRET_ID, index: 0 });
    const { total, shown } = r.snapshot();
    expect(total).toBe(3);
    expect(shown).toEqual([
      {
        at: 0,
        id: "first",
        nameLength: 9,
        argumentsLength: 0,
        thinkingBefore: false,
      },
      {
        at: 1,
        id: "none",
        index: 0,
        nameLength: 0,
        argumentsLength: `{"a":"${SECRET}"}`.length,
        thinkingBefore: true,
      },
      {
        at: 2,
        id: "same-as-0",
        index: 0,
        nameLength: 0,
        argumentsLength: 0,
        thinkingBefore: false,
      },
    ]);
    expect(JSON.stringify(shown)).not.toContain(SECRET);
    expect(JSON.stringify(shown)).not.toContain(SECRET_ID);
  });

  it("keeps the first 40 and the last 10 of 500 deltas, and forgets on reset", () => {
    const r = new ToolCallDeltaRecorder();
    for (let i = 0; i < 500; i++) r.noteDelta({ id: `id-${i}` });
    const { total, shown, omitted } = r.snapshot();
    expect(total).toBe(500);
    expect(shown).toHaveLength(50);
    expect(omitted).toBe(450);
    expect(shown[39].at).toBe(39);
    expect(shown[40].at).toBe(490);
    expect(shown[49].at).toBe(499);
    r.reset();
    expect(r.count).toBe(0);
    expect(r.snapshot().shown).toEqual([]);
  });
});

describe("buildToolCallEvidence", () => {
  const recorder = () => {
    const r = new ToolCallDeltaRecorder();
    r.noteDelta({ function: { name: "read_file", arguments: "{}" } });
    return r;
  };
  const base = { format: "native" as const, toolsOffered: 3 };

  it("returns nothing when no condition fired", () => {
    expect(
      buildToolCallEvidence({
        ...base,
        recorder: recorder(),
        calls: [
          { name: "read_file", args: '{"filepath":"a"}', requiredCount: 1 },
        ],
      }),
    ).toBeUndefined();
  });

  it.each([
    [{ name: "", args: "{}", dropped: true }, "phantom-dropped"],
    [{ name: "", args: '{"a":1}' }, "nameless-with-arguments"],
    [{ name: "nope", args: "{}", offered: false }, "tool-not-offered"],
    [{ name: "read_file", args: "[1]" }, "arguments-not-object"],
    [{ name: "read_file", args: "{" }, "arguments-not-object"],
    [
      { name: "read_file", args: "", requiredCount: 1 },
      "arguments-empty-for-required-parameters",
    ],
  ])("fires for %j", (call, condition) => {
    const e = buildToolCallEvidence({
      ...base,
      recorder: recorder(),
      calls: [call],
    });
    expect(e?.conditions).toContain(condition);
  });

  it("fires for a text-format parse failure and names the parser's message", () => {
    const e = buildToolCallEvidence({
      ...base,
      format: "text",
      dialect: "codeblocks",
      recorder: recorder(),
      calls: [],
      parseError: new Error("Invalid tool name"),
    });
    expect(e?.conditions).toEqual(["text-format-parse-failed"]);
    const text = formatToolCallEvidence(e!);
    expect(text).toContain("Parser: Invalid tool name");
    expect(text).toContain("Tools: text, dialect codeblocks, 3 offered");
    expect(isTextFormatParseError(new Error("Invalid begin arg line"))).toBe(
      true,
    );
    expect(isTextFormatParseError(new Error("other"))).toBe(false);
  });

  it("says unspecified for what it was not told", () => {
    const e = buildToolCallEvidence({
      ...base,
      recorder: recorder(),
      calls: [{ name: "", args: '{"a":1}' }],
    })!;
    const text = formatToolCallEvidence(e);
    expect(text).toContain("Provider: unspecified");
    expect(text).toContain("Model: unspecified");
    expect(text).toContain("Reasoning: unspecified");
    expect(text).toContain("result given to the model: unspecified");
  });
});
