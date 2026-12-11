import type {
  ChatHistoryItem,
  ReadDedupNoteMeta,
  ToolCallState,
} from "core/index.js";
import { READ_DIFF_TAG, READ_HELD_TAG } from "core/tools/readDedup.js";
import { expandOrphanedReadNotes } from "core/tools/readDedupWindow.js";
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
  readDedup?: ReadDedupNoteMeta,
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
    output: [
      {
        name: "Tool Result",
        description: "",
        content: output,
        ...(readDedup && { readDedup }),
      },
    ],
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
const on = { env: {} as NodeJS.ProcessEnv };
const summary = (): ChatHistoryItem => ({
  message: { role: "user", content: "summary" },
  contextItems: [],
  conversationSummary: "what happened",
});

describe("CLI Read dedup", () => {
  it("a Read of a file the history holds unchanged returns a note", () => {
    const copy = read();
    const out = dedupCliReadResult(call, result(FILE), [copy], on);
    expect(out.content.startsWith(READ_HELD_TAG)).toBe(true);
    expect(out.content).toContain("identical to your Read result");
    expect(out.readDedup).toMatchObject({
      copyOf: copy.toolCallStates![0].toolCallId,
      full: result(FILE),
    });
  });

  it("the agent's own Write counts as a copy", () => {
    const write = done(
      "Write",
      { filepath: "src/a.ts", content: FILE },
      "Successfully wrote",
    );
    const out = dedupCliReadResult(call, result(FILE), [write], on);
    expect(out.content).toContain("exactly what you wrote with Write");
    expect(out.readDedup?.copySource).toBe("write");
  });

  it("a changed file returns a diff", () => {
    const changed = FILE.replace("row 7 of", "row seven of");
    const out = dedupCliReadResult(call, result(changed), [read()], on);
    expect(out.content.startsWith(READ_DIFF_TAG)).toBe(true);
    expect(out.content).toContain("+row seven of a.ts");
  });

  it("the Read right after a note returns the whole file", () => {
    const copy = read();
    const note = dedupCliReadResult(call, result(FILE), [copy], on);
    const history = [
      copy,
      done("Read", { filepath: "src/a.ts" }, note.content, note.readDedup),
    ];
    expect(dedupCliReadResult(call, result(FILE), history, on).content).toBe(
      result(FILE),
    );
  });

  it("a flagged note is still a note: the next Read is whole", () => {
    const copy = read();
    const note = dedupCliReadResult(call, result(FILE), [copy], on);
    const flagged = `[Security notice: x]\n\n${note.content}`;
    const history = [
      copy,
      done("Read", { filepath: "src/a.ts" }, flagged, note.readDedup),
    ];
    expect(dedupCliReadResult(call, result(FILE), history, on).content).toBe(
      result(FILE),
    );
  });

  it("a copy before the newest summary is not pointed at", () => {
    expect(
      dedupCliReadResult(call, result(FILE), [read(), summary()], on).content,
    ).toBe(result(FILE));
  });

  it("a note whose copy a compaction took is sent as the full text", () => {
    const copy = read();
    const note = dedupCliReadResult(call, result(FILE), [copy], on);
    const noteItem = done(
      "Read",
      { filepath: "src/a.ts" },
      note.content,
      note.readDedup,
    );
    const sent = expandOrphanedReadNotes([summary(), noteItem]);
    expect(sent[1].toolCallStates![0].output![0].content).toBe(result(FILE));
  });

  it("near the compaction threshold the whole file is returned", () => {
    const out = dedupCliReadResult(call, result(FILE), [read()], {
      ...on,
      nearLimit: true,
    });
    expect(out.content).toBe(result(FILE));
  });

  it("another context (a subagent's own history) holds nothing of the parent's", () => {
    expect(dedupCliReadResult(call, result(FILE), [], on).content).toBe(
      result(FILE),
    );
  });

  it("CONTINUE_DEDUP_READS=0 turns it off; unset is on", () => {
    expect(readDedupEnabled({})).toBe(true);
    expect(readDedupEnabled({ CONTINUE_DEDUP_READS: "off" })).toBe(false);
    const off = { env: { CONTINUE_DEDUP_READS: "0" } as NodeJS.ProcessEnv };
    expect(dedupCliReadResult(call, result(FILE), [read()], off).content).toBe(
      result(FILE),
    );
  });

  it("other tools are untouched", () => {
    const bash = { name: "Bash", arguments: { command: "cat src/a.ts" } };
    expect(dedupCliReadResult(bash, FILE, [read()], on).content).toBe(FILE);
  });
});
