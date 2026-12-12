import { describe, expect, it } from "vitest";
import type { ChatMessage } from "..";
import {
  callLabel,
  describeCall,
  indexResults,
  newestSummaryIndex,
  pathKey,
  RESULT_ID_METADATA_KEY,
  resultIdsByCallId,
  staleResults,
  stampResultIds,
} from "./historyIndex";
import {
  calls,
  edit,
  ideCalls,
  read,
  say,
  shell,
  user,
} from "./historyTestFixtures";

describe("history index", () => {
  it("numbers results by call order, the same for the editor's and the CLI's histories", () => {
    const cli = [
      user("go"),
      calls("", read("a.ts", "A"), read("b.ts", "B")),
      calls("", shell("npm test", "ok")),
    ];
    const ide = [
      user("go"),
      ...ideCalls("", read("a.ts", "A"), read("b.ts", "B")),
      ...ideCalls("", shell("npm test", "ok")),
    ];
    for (const history of [cli, ide]) {
      const results = indexResults(history);
      expect(results.map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
      expect(results.map((r) => r.text)).toEqual(["A", "B", "ok"]);
      expect(results.map((r) => r.kind)).toEqual(["read", "read", "shell"]);
    }
  });

  it("keeps an id when a compaction puts a summary in front of it", () => {
    const history = [
      user("go"),
      calls("", read("a.ts", "A")),
      calls("", read("b.ts", "B")),
    ];
    const before = indexResults(history).map((r) => [r.id, r.text]);
    const compacted = history.map((item, i) =>
      i === 1 ? { ...item, conversationSummary: "summary" } : item,
    );
    expect(indexResults(compacted).map((r) => [r.id, r.text])).toEqual(before);
    expect(newestSummaryIndex(compacted)).toBe(1);
    expect(newestSummaryIndex(history)).toBe(-1);
  });

  it("a call still running keeps its number and has no entry", () => {
    const history = [
      calls("", { tool: "read_file", args: { filepath: "a.ts" } }),
      calls("", read("b.ts", "B")),
    ];
    expect(indexResults(history).map((r) => r.id)).toEqual(["r2"]);
    expect([...resultIdsByCallId(history).values()]).toEqual(["r1", "r2"]);
  });

  it("stamps the id on tool messages and leaves the rest alone", () => {
    const history = [calls("", read("a.ts", "A", { id: "c1" }))];
    const messages: ChatMessage[] = [
      { role: "user", content: "go" },
      { role: "tool", content: "A", toolCallId: "c1" },
      { role: "tool", content: "?", toolCallId: "unknown" },
    ];
    const stamped = stampResultIds(messages, resultIdsByCallId(history));
    expect(stamped[0]).toBe(messages[0]);
    expect(stamped[1].metadata?.[RESULT_ID_METADATA_KEY]).toBe("r1");
    expect(stamped[2]).toBe(messages[2]);
  });

  it("one key for the ways a path is written", () => {
    expect(pathKey("./src/a.ts")).toBe("src/a.ts");
    expect(pathKey("C:\\repo\\Src\\A.ts")).toBe("src/a.ts");
    expect(pathKey("file:///repo/src/a.ts")).toBe("src/a.ts");
    expect(pathKey("")).toBeUndefined();
  });

  it("reads a file from a shell command that prints one", () => {
    expect(
      describeCall("Bash", { command: "cd repo && cat src/a.ts" }),
    ).toMatchObject({
      kind: "read",
      pathKey: "src/a.ts",
    });
    expect(
      describeCall("run_terminal_command", {
        command: "sed -n 10,40p src/a.ts",
      }),
    ).toMatchObject({ kind: "read", startLine: 10, endLine: 40 });
    expect(describeCall("Bash", { command: "npm test" }).kind).toBe("shell");
    expect(describeCall("Bash", { command: "sed -i s/a/b/ a.ts" }).kind).toBe(
      "shell",
    );
  });

  it("labels a call by its tool and subject", () => {
    expect(callLabel("read_file", { filepath: "src/a.ts" })).toBe(
      "read_file src/a.ts",
    );
    expect(callLabel("Bash", '{"command":"npm   test"}')).toBe("Bash npm test");
    expect(callLabel("task_list", {})).toBe("task_list");
  });
});

describe("stale results", () => {
  const staleOf = (history: ReturnType<typeof calls>[], options = {}) =>
    Object.fromEntries(staleResults(indexResults(history), options));

  it("a later read of the whole file replaces an earlier one", () => {
    const history = [
      calls("", read("a.ts", "v1")),
      calls("", read("b.ts", "other")),
      calls("", read("a.ts", "v1")),
    ];
    expect(staleOf(history)).toEqual({ 1: { by: 3, reason: "reread" } });
  });

  it("a later read of part of a file does not replace the whole", () => {
    const history = [
      calls("", read("a.ts", "whole")),
      calls("", {
        tool: "read_file_range",
        args: { filepath: "a.ts", startLine: 5, endLine: 9 },
        result: "part",
      }),
    ];
    expect(staleOf(history)).toEqual({});
  });

  it("a range is replaced by a range that contains it", () => {
    const range = (startLine: number, endLine: number) => ({
      tool: "read_file_range",
      args: { filepath: "a.ts", startLine, endLine },
      result: `${startLine}-${endLine}`,
    });
    expect(staleOf([calls("", range(5, 9)), calls("", range(1, 20))])).toEqual({
      1: { by: 2, reason: "reread" },
    });
  });

  it("an edit makes the earlier read stale, and can be left out", () => {
    const history = [calls("", read("a.ts", "v1")), calls("", edit("a.ts"))];
    expect(staleOf(history)).toEqual({ 1: { by: 2, reason: "edited" } });
    expect(staleOf(history, { edited: false })).toEqual({});
  });

  it("the same command again replaces the earlier run", () => {
    const history = [
      calls("", shell("npm test", "1 failed")),
      calls("", shell("npm run build", "ok")),
      calls("", shell("npm test", "all passed")),
    ];
    expect(staleOf(history)).toEqual({ 1: { by: 3, reason: "rerun" } });
  });

  it("a failed call and a read note replace nothing", () => {
    const history = [
      calls("", read("a.ts", "v1")),
      calls("", read("a.ts", "not found", { status: "errored" })),
      calls("", read("a.ts", "unchanged since r1", { note: true })),
      calls("", edit("a.ts", { status: "errored" })),
    ];
    expect(staleOf(history)).toEqual({});
  });

  it("an item of only text has no results", () => {
    expect(indexResults([user("hi"), say("hello")])).toEqual([]);
  });
});
