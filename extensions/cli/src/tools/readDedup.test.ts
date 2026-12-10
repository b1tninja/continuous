import type { ChatHistoryItem, ToolCallState } from "core/index.js";
import { READ_DIFF_TAG, READ_HELD_TAG } from "core/tools/readDedup.js";
import { describe, expect, it } from "vitest";

import { dedupCliReadResult, readDedupEnabled } from "./readDedup.js";

const FILE = Array.from({ length: 50 }, (_, i) => `row ${i + 1} of a.ts`).join(
  "\n",
);
const result = (text: string) => `Content of src/a.ts:\n${text}`;

let ids = 0;
function done(
  name: string,
  args: Record<string, unknown>,
  output: string,
): ChatHistoryItem {
  const id = `t${++ids}`;
  const state: ToolCallState = {
    toolCallId: id,
    toolCall: {
      id,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    },
    status: "done",
    parsedArgs: args,
    output: [{ name: "Tool Result", description: "", content: output }],
  };
  return {
    message: { role: "assistant", content: "", toolCalls: [] },
    contextItems: [],
    toolCallStates: [state],
  };
}
const read = (text = FILE) =>
  done("Read", { filepath: "src/a.ts" }, result(text));
const call = { name: "Read", arguments: { filepath: "./src/a.ts" } };
const on = {} as NodeJS.ProcessEnv;

describe("CLI Read dedup", () => {
  it("a Read of a file the history holds unchanged returns a note", () => {
    const out = dedupCliReadResult(call, result(FILE), [read()], on);
    expect(out.startsWith(READ_HELD_TAG)).toBe(true);
    expect(out).toContain("unchanged since your Read result");
  });

  it("the agent's own Write counts as a copy", () => {
    const write = done(
      "Write",
      { filepath: "src/a.ts", content: FILE },
      "Successfully wrote",
    );
    const out = dedupCliReadResult(call, result(FILE), [write], on);
    expect(out).toContain("exactly what you wrote with Write");
  });

  it("a changed file returns a diff", () => {
    const changed = FILE.replace("row 7 of", "row seven of");
    const out = dedupCliReadResult(call, result(changed), [read()], on);
    expect(out.startsWith(READ_DIFF_TAG)).toBe(true);
    expect(out).toContain("+row seven of a.ts");
  });

  it("the Read right after a note returns the whole file", () => {
    const note = dedupCliReadResult(call, result(FILE), [read()], on);
    const history = [read(), done("Read", { filepath: "src/a.ts" }, note)];
    expect(dedupCliReadResult(call, result(FILE), history, on)).toBe(
      result(FILE),
    );
  });

  it("a copy before the newest summary is not pointed at", () => {
    const summary: ChatHistoryItem = {
      message: { role: "user", content: "summary" },
      contextItems: [],
      conversationSummary: "what happened",
    };
    expect(dedupCliReadResult(call, result(FILE), [read(), summary], on)).toBe(
      result(FILE),
    );
  });

  it("another context (a subagent's own history) holds nothing of the parent's", () => {
    expect(dedupCliReadResult(call, result(FILE), [], on)).toBe(result(FILE));
  });

  it("CONTINUE_DEDUP_READS=0 turns it off; unset is on", () => {
    expect(readDedupEnabled({})).toBe(true);
    expect(readDedupEnabled({ CONTINUE_DEDUP_READS: "off" })).toBe(false);
    const off = { CONTINUE_DEDUP_READS: "0" } as NodeJS.ProcessEnv;
    expect(dedupCliReadResult(call, result(FILE), [read()], off)).toBe(
      result(FILE),
    );
  });

  it("other tools are untouched", () => {
    const bash = { name: "Bash", arguments: { command: "cat src/a.ts" } };
    expect(dedupCliReadResult(bash, FILE, [read()], on)).toBe(FILE);
  });
});
