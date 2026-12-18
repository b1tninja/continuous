import { BaseSessionMetadata } from "core";
import { describe, expect, it } from "vitest";
import {
  HistorySort,
  isPinned,
  sortSessions,
  splitPinnedSessions,
} from "./util";

const s = (
  id: string,
  extra: Partial<BaseSessionMetadata> = {},
): BaseSessionMetadata => ({
  sessionId: id,
  title: id,
  dateCreated: "0",
  workspaceDirectory: "",
  ...extra,
});

const ids = (list: BaseSessionMetadata[]) => list.map((x) => x.sessionId);

describe("sortSessions", () => {
  it("orders newest first by default sort and does not change the input", () => {
    const input = [
      s("old", { dateCreated: "100" }),
      s("new", { dateCreated: "300" }),
      s("mid", { dateCreated: "200" }),
    ];
    expect(ids(sortSessions(input, HistorySort.Recent))).toEqual([
      "new",
      "mid",
      "old",
    ]);
    expect(ids(input)).toEqual(["old", "new", "mid"]);
  });

  it("orders by title ignoring case and reading numbers as numbers", () => {
    const input = [s("b10"), s("B2"), s("a")];
    expect(ids(sortSessions(input, HistorySort.Title))).toEqual([
      "a",
      "B2",
      "b10",
    ]);
  });

  it("orders by message count, most first, a missing count as zero", () => {
    const input = [
      s("none"),
      s("many", { messageCount: 9 }),
      s("few", { messageCount: 2 }),
    ];
    expect(ids(sortSessions(input, HistorySort.Messages))).toEqual([
      "many",
      "few",
      "none",
    ]);
  });

  it("keeps the input order for ties", () => {
    const input = [s("x", { title: "same" }), s("y", { title: "same" })];
    expect(ids(sortSessions(input, HistorySort.Title))).toEqual(["x", "y"]);
  });

  it("handles an empty list", () => {
    expect(sortSessions([], HistorySort.Title)).toEqual([]);
  });
});

describe("splitPinnedSessions", () => {
  it("separates pinned sessions, the latest pin first", () => {
    const input = [
      s("a"),
      s("p1", { pinned: 10 }),
      s("b"),
      s("p2", { pinned: 20 }),
    ];
    const { pinned, rest } = splitPinnedSessions(input);
    expect(ids(pinned)).toEqual(["p2", "p1"]);
    expect(ids(rest)).toEqual(["a", "b"]);
  });

  it("treats a pin time of 0 as pinned", () => {
    expect(isPinned(s("z", { pinned: 0 }))).toBe(true);
    expect(ids(splitPinnedSessions([s("z", { pinned: 0 })]).pinned)).toEqual([
      "z",
    ]);
  });

  it("answers empty groups for an empty list", () => {
    expect(splitPinnedSessions([])).toEqual({ pinned: [], rest: [] });
  });
});
