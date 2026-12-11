import { describe, expect, it } from "vitest";

import type { ChatHistoryItem, ContextItem, ToolCallState } from "..";
import { INJECTION_NOTICE_MARKER } from "./permissions/injection";
import {
  compactDiff,
  dedupFileRead,
  fileKey,
  nearContextLimit,
  normalizeFileText,
  READ_DIFF_TAG,
  READ_HELD_TAG,
} from "./readDedup";
import { dedupIdeReadOutput, describeIdeHeld } from "./readDedupIde";
import { heldWindow } from "./readDedupWindow";

const URI = "file:///d%3A/repo/src/a.ts";
const lines = (n: number, tag = "line") =>
  Array.from({ length: n }, (_, i) => `${tag} ${i + 1} of the file`).join("\n");
const FILE = lines(60);

let ids = 0;
function state(
  name: string,
  args: Record<string, unknown>,
  output: Partial<ContextItem>[] | undefined,
  status: ToolCallState["status"] = "done",
): ToolCallState {
  const id = `c${++ids}`;
  return {
    toolCallId: id,
    toolCall: {
      id,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    },
    status,
    parsedArgs: args,
    output: output?.map((o) => ({
      name: "a.ts",
      description: "src/a.ts",
      content: "",
      uri: { type: "file", value: URI },
      ...o,
    })),
  };
}
const item = (...states: ToolCallState[]): ChatHistoryItem => ({
  message: { role: "assistant", content: "", toolCalls: [] },
  contextItems: [],
  toolCallStates: states,
});
const read = (content = FILE) =>
  state("read_file", { filepath: "src/a.ts" }, [{ content }]);
const fresh = (content: string, extra: Partial<ContextItem> = {}) => [
  {
    name: "a.ts",
    description: "src/a.ts",
    content,
    uri: { type: "file" as const, value: URI },
    ...extra,
  },
];
const again = (history: ChatHistoryItem[], content = FILE, opts = {}) =>
  dedupIdeReadOutput(
    "read_file",
    { filepath: "src/a.ts" },
    fresh(content),
    history,
    opts,
  )[0].content;

describe("read dedup at insertion", () => {
  it("an unchanged file read again points at the copy held", () => {
    const text = again([item(read())]);
    expect(text.startsWith(READ_HELD_TAG)).toBe(true);
    expect(text).toContain("src/a.ts is identical to your read_file result");
    expect(text).toContain("the previous tool result");
    expect(text).toContain("all 60 lines");
    expect(text.length).toBeLessThan(FILE.length / 2);
  });

  it("names how far back the copy is", () => {
    const other = state("ls", {}, [{ content: "x", uri: undefined }]);
    const text = again([item(read()), item(other, other)]);
    expect(text).toContain("3 tool results ago");
  });

  it("a small change returns a diff against the copy held", () => {
    const changed = FILE.replace("line 30 of the file", "line thirty changed");
    const text = again([item(read())], changed);
    expect(text.startsWith(READ_DIFF_TAG)).toBe(true);
    expect(text).toContain("-line 30 of the file");
    expect(text).toContain("+line thirty changed");
    expect(text).toContain("the file now has 60 lines");
    expect(text).not.toContain("line 10 of the file");
  });

  it("a large change returns the full text", () => {
    const rewritten = lines(60, "other");
    expect(again([item(read())], rewritten)).toBe(rewritten);
  });

  it("an external edit is seen: the fresh text is compared, not a timestamp", () => {
    const edited = FILE + "\nappended by someone else";
    const text = again([item(read())], edited);
    expect(text.startsWith(READ_DIFF_TAG)).toBe(true);
    expect(text).toContain("+appended by someone else");
  });

  it("the read after a note returns the full text, so it never loops", () => {
    const first = again([item(read())]);
    const note = read(first);
    expect(again([item(read()), item(note)])).toBe(FILE);
    // ...and the full copy it returned is the one the next note points at
    const full = read(FILE);
    expect(again([item(read()), item(note), item(full)])).toContain(
      READ_HELD_TAG,
    );
  });

  it("a read rounds after a note, with other work between, gets a note again", () => {
    const note = read(again([item(read())]));
    const other = () =>
      item(state("ls", {}, [{ content: "x", uri: undefined }]));
    const history = [item(read()), item(note), other(), other()];
    expect(again(history)).toContain(READ_HELD_TAG);
    // ...but in the round right after the note it is full
    expect(again([item(read()), item(note), other()])).toBe(FILE);
    const current = item(
      state("read_file", { filepath: "src/a.ts" }, undefined, "calling"),
    );
    expect(again([item(read()), item(note), current])).toBe(FILE);
  });

  it("a diff counts as a note: the next read is full", () => {
    const changed = FILE.replace("line 3 of", "line three of");
    const diff = read(again([item(read())], changed));
    expect(again([item(read()), item(diff)], changed)).toBe(changed);
  });

  it("the agent's own whole-file write is a held copy", () => {
    const write = state(
      "create_new_file",
      { filepath: "src/a.ts", contents: FILE },
      [{ content: "File created successfuly" }],
    );
    const text = again([item(write)]);
    expect(text).toContain("exactly what you wrote with create_new_file");
  });

  it("an append is not a whole-file write", () => {
    const write = state(
      "create_new_file",
      { filepath: "src/a.ts", contents: FILE, append: true },
      [{ content: "Added to the file" }],
    );
    expect(again([item(write)])).toBe(FILE);
  });

  it("a failed write holds nothing", () => {
    const write = state(
      "create_new_file",
      { filepath: "src/a.ts", contents: FILE },
      [{ content: "failed" }],
      "errored",
    );
    expect(again([item(write)])).toBe(FILE);
  });

  it("a copy outside the window (compacted) is not pointed at", () => {
    // The caller passes only what follows the newest summary
    const history = [item(read())];
    const afterSummary = history.slice(1);
    expect(again(afterSummary)).toBe(FILE);
  });

  it("a result removed with Choose what to keep is not held", () => {
    const r = read();
    const removed = {
      ...item(r),
      removedByUser: { toolResults: [r.toolCallId] },
    };
    expect(again([removed])).toBe(FILE);
    expect(again([{ ...item(read()), removedByUser: { turn: true } }])).toBe(
      FILE,
    );
  });

  it("near the window's limit the full text is returned", () => {
    expect(again([item(read())], FILE, { nearLimit: true })).toBe(FILE);
    expect(nearContextLimit([item(read())], 100)).toBe(true);
    expect(nearContextLimit([item(read())], 1_000_000)).toBe(false);
  });

  it("the setting off returns the full text", () => {
    expect(again([item(read())], FILE, { enabled: false })).toBe(FILE);
  });

  it("line endings and a byte order mark do not count as a change", () => {
    const crlf = "\uFEFF" + FILE.replace(/\n/g, "\r\n") + "\r\n";
    expect(again([item(read())], crlf)).toContain(READ_HELD_TAG);
    expect(normalizeFileText("a\r\nb\r\n\n")).toBe("a\nb");
  });

  it("a short file is returned whole", () => {
    expect(again([item(read("tiny"))], "tiny")).toBe("tiny");
  });

  it("a flagged copy is not used: its text has a notice in front", () => {
    const flagged = read(`${INJECTION_NOTICE_MARKER} careful\n${FILE}`);
    expect(describeIdeHeld(flagged)).toBeUndefined();
    expect(again([item(flagged)])).toBe(FILE);
  });

  it("a range inside a held whole copy is already held", () => {
    const slice = FILE.split("\n").slice(9, 40).join("\n");
    const out = dedupIdeReadOutput(
      "read_file_range",
      { filepath: "src/a.ts", startLine: 10, endLine: 40 },
      fresh(slice, { description: "src/a.ts (lines 10-40)" }),
      [item(read())],
    );
    expect(out[0].content).toContain(
      "Lines 10-40 of src/a.ts are identical to",
    );
    expect(out[0].content).toContain("all 60 lines");
  });

  it("a range inside a held range is held; one past it is read", () => {
    const held = state(
      "read_file_range",
      { filepath: "src/a.ts", startLine: 5, endLine: 50 },
      [{ content: FILE.split("\n").slice(4, 50).join("\n") }],
    );
    const inner = FILE.split("\n").slice(9, 40).join("\n");
    const ask = (start: number, end: number, text: string) =>
      dedupIdeReadOutput(
        "read_file_range",
        { filepath: "src/a.ts", startLine: start, endLine: end },
        fresh(text),
        [item(held)],
      )[0].content;
    expect(ask(10, 40, inner)).toContain("which holds lines 5-50");
    const past = FILE.split("\n").slice(29, 60).join("\n");
    expect(ask(30, 60, past)).toBe(past);
  });

  it("a whole read is not answered from a range alone", () => {
    const held = state(
      "read_file_range",
      { filepath: "src/a.ts", startLine: 1, endLine: 60 },
      [{ content: FILE }],
    );
    expect(again([item(held)])).toBe(FILE);
  });

  it("parallel reads: the second of one round points at the first", () => {
    const first = read();
    // The second call of the same item, still running, holds nothing yet
    const second = state(
      "read_file",
      { filepath: "src/a.ts" },
      undefined,
      "calling",
    );
    expect(again([item(first, second)])).toContain(READ_HELD_TAG);
  });

  it("read_currently_open_file is checked inside its fence", () => {
    const fenced = "```src/a.ts\n" + FILE + "\n```";
    const out = dedupIdeReadOutput(
      "read_currently_open_file",
      {},
      fresh(fenced),
      [item(read())],
    );
    expect(out[0].content).toContain("src/a.ts is identical to");
    expect(out[0].uri?.value).toBe(URI);
  });

  it("other tools are left alone", () => {
    const out = fresh(FILE);
    expect(dedupIdeReadOutput("ls", {}, out, [item(read())])).toBe(out);
  });

  it("file keys ignore slashes, encoding and drive letter case", () => {
    expect(fileKey("file:///d%3A/Repo/a.ts")).toBe(fileKey("D:\\repo\\a.ts"));
    expect(fileKey("/home/x/A.ts")).not.toBe(fileKey("/home/x/a.ts"));
  });

  it("compactDiff gives hunks with line numbers and no file header", () => {
    const d = compactDiff("a\nb\nc\n", "a\nB\nc\n");
    expect(d).toMatch(/^@@ -1,3 \+1,3 @@/);
    expect(d).not.toContain("---");
  });

  it("the window counts results, notes and copies", () => {
    const w = heldWindow(
      [item(read(), read(again([item(read())])))],
      describeIdeHeld,
    );
    expect(w.results).toBe(2);
    expect(w.copies).toHaveLength(1);
    expect(w.lastWasNote.size).toBe(1);
    expect(
      dedupFileRead(
        { key: fileKey(URI), path: "a", tool: "read_file" },
        FILE,
        w,
      ).kind,
    ).toBe("full");
  });
});
