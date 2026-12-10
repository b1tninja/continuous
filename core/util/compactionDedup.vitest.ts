import { describe, expect, it } from "vitest";
import type { ChatMessage } from "..";
import { dedupeForSummary, MIN_DEDUP_CHARS } from "./compactionDedup";

const big = (label: string, n = MIN_DEDUP_CHARS * 2) =>
  `${label}\n${"x".repeat(n)}`;

let ids = 0;
/** An assistant call and its result. */
function call(
  name: string,
  args: Record<string, unknown>,
  result: string,
): ChatMessage[] {
  const id = `c${++ids}`;
  return [
    {
      role: "assistant",
      content: "",
      toolCalls: [
        {
          id,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
    { role: "tool", content: result, toolCallId: id },
  ];
}

const results = (messages: ChatMessage[]) =>
  messages.filter((m) => m.role === "tool").map((m) => m.content as string);

/** Every call still has its result, and nothing was added or removed. */
function expectPairsValid(before: ChatMessage[], after: ChatMessage[]) {
  expect(after).toHaveLength(before.length);
  after.forEach((m, i) => {
    expect(m.role).toBe(before[i].role);
    if (m.role === "tool") {
      expect(m.toolCallId).toBe((before[i] as typeof m).toolCallId);
    }
    if (m.role === "assistant") {
      expect(m.toolCalls?.map((c) => c.id)).toEqual(
        (before[i] as typeof m).toolCalls?.map((c) => c.id),
      );
      for (const c of m.toolCalls ?? []) {
        expect(() => JSON.parse(c.function?.arguments ?? "")).not.toThrow();
      }
    }
  });
}

describe("dedupeForSummary", () => {
  it("keeps the latest of repeated reads of one file and points earlier ones at it", () => {
    const messages = [
      { role: "user", content: "look at a.ts" } as ChatMessage,
      ...call("read_file", { filepath: "src/a.ts" }, big("version 1")),
      ...call("read_file", { filepath: "src/a.ts" }, big("version 2")),
      ...call("read_file", { filepath: "./src/a.ts" }, big("version 3")),
    ];
    const { messages: out, stats } = dedupeForSummary(messages);
    const r = results(out);
    expect(r[2]).toContain("version 3");
    expect(r[0]).toMatch(/earlier result of read_file src\/a\.ts.*#7/);
    expect(r[1]).toMatch(/latest read is in #7/);
    expect(stats.supersededReads["read_file src/a.ts"]).toBe(2);
    expect(stats.charsAfter).toBeLessThan(stats.charsBefore);
    expectPairsValid(messages, out);
  });

  it("never touches the only copy", () => {
    const messages = [
      ...call("read_file", { filepath: "a.ts" }, big("only a")),
      ...call("read_file", { filepath: "b.ts" }, big("only b")),
      ...call("run_terminal_command", { command: "npm test" }, big("pass")),
    ];
    const { messages: out } = dedupeForSummary(messages);
    expect(out).toEqual(messages);
  });

  it("does not merge reads of different ranges of one file", () => {
    const messages = [
      ...call("read_file_range", { filepath: "a.ts", start: 1 }, big("top")),
      ...call("read_file_range", { filepath: "a.ts", start: 90 }, big("end")),
    ];
    expect(results(dedupeForSummary(messages).messages)).toEqual(
      results(messages),
    );
  });

  it("cuts a write a later write of the same file replaces to an excerpt", () => {
    const first = `first draft ${"a".repeat(2000)}`;
    const messages = [
      ...call("create_new_file", { filepath: "f.py", contents: first }, "ok"),
      ...call(
        "create_new_file",
        { filepath: "f.py", contents: `second ${"b".repeat(2000)}` },
        "ok",
      ),
    ];
    const { messages: out, stats } = dedupeForSummary(messages);
    const args = (i: number) =>
      JSON.parse(
        (out[i] as { toolCalls: { function: { arguments: string } }[] })
          .toolCalls[0].function.arguments,
      );
    expect(args(0).contents).toMatch(/^first draft a+…/);
    expect(args(0).contents).toContain("later state is in #3");
    expect(args(0).contents.length).toBeLessThan(500);
    expect(args(2).contents).toMatch(/^second b{2000}$/);
    expect(stats.supersededWrites).toBe(1);
    expectPairsValid(messages, out);
  });

  it("cuts an edit a later whole-file read shows, and a read the file was rewritten after", () => {
    const messages = [
      ...call("read_file", { filepath: "g.ts" }, big("before")),
      ...call(
        "single_find_and_replace",
        {
          filepath: "g.ts",
          old_string: "o".repeat(800),
          new_string: "n".repeat(800),
        },
        "edited",
      ),
      ...call("read_file", { filepath: "g.ts" }, big("after")),
    ];
    const { messages: out } = dedupeForSummary(messages);
    const edit = JSON.parse(
      (out[2] as { toolCalls: { function: { arguments: string } }[] })
        .toolCalls[0].function.arguments,
    );
    expect(edit.new_string).toContain("later state is in #6");
    expect(results(out)[0]).toContain("latest read is in #6");
    expect(results(out)[2]).toContain("after");
  });

  it("stubs identical command output, keeping the latest", () => {
    const output = big("3 passed");
    const messages = [
      ...call("run_terminal_command", { command: "npm test" }, output),
      { role: "user", content: "again" } as ChatMessage,
      ...call("run_terminal_command", { command: "npm test" }, output),
      ...call("run_terminal_command", { command: "npm test" }, big("1 failed")),
    ];
    const { messages: out, stats } = dedupeForSummary(messages);
    const r = results(out);
    expect(r[0]).toMatch(/identical to #5/);
    expect(r[1]).toBe(output);
    expect(r[2]).toContain("1 failed");
    expect(stats.identicalOutputs).toBe(1);
    expectPairsValid(messages, out);
  });

  it("stubs repeated attachments in user messages", () => {
    const file = big("// util.ts");
    const messages: ChatMessage[] = [
      {
        role: "user",
        content: [
          { type: "text", text: file },
          { type: "text", text: "fix it" },
        ],
      },
      { role: "assistant", content: "done" },
      {
        role: "user",
        content: [
          { type: "text", text: file },
          { type: "text", text: "and again" },
        ],
      },
    ];
    const { messages: out, stats } = dedupeForSummary(messages);
    const parts = (i: number) =>
      out[i].content as { type: string; text: string }[];
    expect(parts(0)[0].text).toMatch(/attachment identical to one in #3/);
    expect(parts(0)[0].text).toContain("// util.ts");
    expect(parts(0)[1].text).toBe("fix it");
    expect(parts(2)[0].text).toBe(file);
    expect(stats.repeatedAttachments).toBe(1);
  });

  it("does not change its input and is deterministic", () => {
    const messages = [
      ...call("read_file", { filepath: "a.ts" }, big("1")),
      ...call("read_file", { filepath: "a.ts" }, big("2")),
    ];
    const before = JSON.stringify(messages);
    const a = dedupeForSummary(messages);
    const b = dedupeForSummary(messages);
    expect(JSON.stringify(messages)).toBe(before);
    expect(a).toEqual(b);
  });
});
