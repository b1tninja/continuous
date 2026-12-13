import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatHistoryItem } from "..";
import { clearRecallStore, rememberMasked } from "../util/contextAgeing";
import { body, calls, read, shell, user } from "../util/historyTestFixtures";

const sessions = new Map<string, ChatHistoryItem[]>();
vi.mock("../util/history", () => ({
  default: {
    load: (sessionId: string) => {
      if (sessionId === "unreadable") throw new Error("cannot read");
      return { sessionId, history: sessions.get(sessionId) ?? [] };
    },
  },
}));

import { getConfigDependentToolDefinitions } from ".";
import { BuiltInToolNames } from "./builtIn";
import { recallImpl } from "./implementations/recall";
import { searchHistoryImpl } from "./implementations/searchHistory";

const params = {
  rules: [],
  modelName: "gpt-4",
  enableExperimentalTools: false,
  isRemote: true,
  ide: {} as any,
};

const extras = (sessionId?: string) => ({ sessionId }) as any;

afterEach(() => {
  clearRecallStore();
  sessions.clear();
});

describe("recall and search_history tools", () => {
  it("are in the config's tool list, so a call is found", async () => {
    const names = (await getConfigDependentToolDefinitions(params)).map(
      (t) => t.function.name,
    );
    expect(names).toContain(BuiltInToolNames.Recall);
    expect(names).toContain(BuiltInToolNames.SearchHistory);
  });

  it("recall reads a result from the saved session, in a process that never masked it", async () => {
    sessions.set("s1", [
      user("go"),
      calls("", read("src/a.ts", body("alpha", 3))),
    ]);
    const out = await recallImpl({ id: " r1 " }, extras("s1"));
    expect(out[0].content).toContain("r1 read_file src/a.ts");
    expect(out[0].content).toContain("alpha line 3 of the file");
  });

  it("recall takes a line for a long text", async () => {
    sessions.set("s1", [calls("", read("a.ts", body("alpha", 50)))]);
    const out = await recallImpl({ id: "r1", line: 40 }, extras("s1"));
    expect(out[0].content.split("\n")[1]).toBe("alpha line 40 of the file");
  });

  it("a mask- handle is answered by this process's store", async () => {
    rememberMasked([
      {
        handle: "mask-abc",
        toolCallId: "c",
        toolName: "t",
        index: 0,
        original: "FULL BODY",
        originalChars: 9,
      },
    ]);
    const out = await recallImpl({ id: "mask-abc" }, extras("s1"));
    expect(out[0].content).toBe("mask-abc\nFULL BODY");
  });

  it("an unknown id says where to look, never to call recall again", async () => {
    sessions.set("s1", [calls("", read("a.ts", "A"))]);
    const unknown = await recallImpl({ id: "r7" }, extras("s1"));
    expect(unknown[0].content).toContain("r1 to r1");
    expect(unknown[0].content).toContain("search_history");
    const handle = await recallImpl({ id: "mask-zzz" }, extras("s1"));
    expect(handle[0].content).toContain("search_history");
    for (const sessionId of [undefined, "unreadable", "empty"]) {
      const none = await recallImpl({ id: "r1" }, extras(sessionId));
      expect(none[0].content).toContain("read_file reads it as it is now");
      expect(none[0].content).not.toMatch(/try again|retry/i);
    }
  });

  it("search_history finds a result in the saved session and names the recall call", async () => {
    sessions.set("s1", [
      user("go"),
      calls("", read("src/a.ts", body("alpha", 3))),
      calls("", shell("npm test", "FAIL parser.test.ts: unexpected token")),
    ]);
    const out = await searchHistoryImpl(
      { query: "unexpected token" },
      extras("s1"),
    );
    expect(out[0].content).toContain('-> recall {"id":"r2"}');
    const none = await searchHistoryImpl({ query: "x" }, extras(undefined));
    expect(none[0].content).toContain("grep_search searches the files");
  });
});
