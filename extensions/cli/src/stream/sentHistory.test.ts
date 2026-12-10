import type { ChatHistoryItem, Session } from "core/index.js";
import type { EnvironmentNotice } from "core/util/environmentMessages.js";
import { createLoop, startItemRun } from "core/util/loopMode.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { summaryItem } from "../compaction.js";
import { noticesFromTurn } from "../environmentContext.js";
import { renderMarkdown } from "../export/transcript.js";
import { resetLoopMemory } from "../loop/loopSession.js";
import { getCurrentSession, startNewSession } from "../session.js";

import { checkpointIndex, fromCheckpoint, userTurnsIn } from "./checkpoint.js";
import { rebaseLoopRun, sentHistory } from "./sentHistory.js";

const svc = vi.hoisted(() => ({ ready: true }));
vi.mock("../services/index.js", () => ({
  services: {
    chatHistory: { isReady: () => svc.ready },
    toolPermissions: { getState: () => ({ currentMode: "normal" }) },
  },
}));

const user = (content: string): ChatHistoryItem => ({
  message: { role: "user", content },
  contextItems: [],
});
const assistant = (content: string): ChatHistoryItem => ({
  message: { role: "assistant", content },
  contextItems: [],
});

/** u0 a0 u1 a1 [summary] u2 a2 */
const compacted = (): ChatHistoryItem[] => [
  user("u0"),
  assistant("a0"),
  user("u1"),
  assistant("a1"),
  summaryItem("SUMMARY"),
  user("u2"),
  assistant("a2"),
];

const notice = (
  userTurn: number,
  text: string,
  kind?: EnvironmentNotice["kind"],
): EnvironmentNotice => ({
  userTurn,
  localDay: "2026-11-12",
  text,
  ...(kind && { kind }),
});

describe("the request after a compaction starts at its summary", () => {
  beforeEach(() => {
    svc.ready = true;
    resetLoopMemory();
    startNewSession();
  });

  it("sends from the newest summary, counting the person's turns before it", () => {
    const history = compacted();
    expect(checkpointIndex(history)).toBe(4);
    const sent = sentHistory(history);
    expect(sent.history.map((h) => h.message.content)).toEqual([
      "Previous conversation summary:\n\nSUMMARY",
      "u2",
      "a2",
    ]);
    // u0 and u1: the summary is not a turn of the person's
    expect(sent.userTurnBase).toBe(2);
    expect(userTurnsIn(history)).toBe(3);
    expect(fromCheckpoint(history)).toHaveLength(3);
  });

  it("an uncompacted history is sent as it is", () => {
    const history = [user("u0"), assistant("a0")];
    expect(sentHistory(history)).toEqual({ history, userTurnBase: 0 });
    expect(fromCheckpoint(history)).toBe(history);
  });

  it("a Loop run whose prompt the summary covers keeps its prompt, on the summary", () => {
    const history = compacted();
    const now = new Date("2026-11-12T09:00:00Z");
    const plan = {
      items: [{ id: "1", text: "the item", status: "in_progress" as const }],
      updatedAt: now.toISOString(),
    };
    getCurrentSession().taskPlan = plan;
    getCurrentSession().loop = startItemRun(
      createLoop(plan, { now, sessionTokens: 0 }),
      "1",
      2,
      now,
    );
    const sent = sentHistory(history);
    const first = String(sent.history[0].message.content);
    expect(first.startsWith("Previous conversation summary:\n\nSUMMARY")).toBe(
      true,
    );
    expect(first).toContain("\n\nu1");
    expect(first).toContain("the item");
    expect(sent.history[0].cachePin).toBe(true);
    expect(sent.history.slice(1).map((h) => h.message.content)).toEqual([
      "u2",
      "a2",
    ]);
  });

  it("a compaction before a Loop run's prompt moves the run on by one", () => {
    const now = new Date("2026-11-12T09:00:00Z");
    const plan = {
      items: [{ id: "1", text: "x", status: "in_progress" as const }],
      updatedAt: now.toISOString(),
    };
    const session: Session = getCurrentSession();
    session.loop = startItemRun(
      createLoop(plan, { now, sessionTokens: 0 }),
      "1",
      5,
      now,
    );
    rebaseLoopRun(6);
    expect(session.loop?.current?.historyIndex).toBe(5);
    rebaseLoopRun(5);
    expect(getCurrentSession().loop?.current?.historyIndex).toBe(6);
    // A subagent's history is not the loop's
    svc.ready = false;
    rebaseLoopRun(0);
    expect(getCurrentSession().loop?.current?.historyIndex).toBe(6);
  });
});

describe("notices are numbered over the whole history", () => {
  const notices = [
    notice(0, "CHANGE", "change"),
    notice(0, "OLD-DATE"),
    notice(1, "DATE"),
    notice(1, "COMMANDS", "commands"),
    notice(2, "LATER"),
  ];

  it("unchanged without a summary or an earlier turn", () => {
    expect(noticesFromTurn(notices, 0, false)).toEqual(notices);
  });

  it("the summary carries the change notices and the last date before it", () => {
    const placed = noticesFromTurn(notices, 2, true);
    expect(placed.map((n) => [n.text, n.userTurn])).toEqual([
      ["CHANGE", 0],
      ["DATE", 0],
      ["LATER", 1],
    ]);
  });

  it("a Loop run's first message carries them when no summary opens it", () => {
    const placed = noticesFromTurn(notices, 2, false);
    expect(placed.map((n) => [n.text, n.userTurn])).toEqual([
      ["CHANGE", 0],
      ["DATE", 0],
      ["LATER", 0],
    ]);
  });
});

describe("what shows a compacted history", () => {
  it("the export keeps every turn and marks the summary", () => {
    const text = renderMarkdown({
      sessionId: "s",
      title: "t",
      workspaceDirectory: "",
      history: compacted(),
    });
    expect(text).toContain("u0");
    expect(text).toContain("## Summary\n\nSUMMARY");
    expect(text).not.toContain("Previous conversation summary");
  });
});
