import { act, renderHook } from "@testing-library/react";
import type { ChatHistoryItem, RuleWithSource } from "core";
import { hasUnloaded, unloadedEnd } from "core/util/unloadedHistory";
import { createElement, type PropsWithChildren } from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdeMessengerProvider } from "../../context/IdeMessenger";
import { useDeleteCompaction } from "../../util/compactConversation";
import { selectRuntime } from "../sessions/scope";
import { switchSession } from "../sessions/runtimesSlice";
import {
  applyPreparedSummary,
  deleteCompaction,
  fillHistoryRange,
  newSession,
  setLoadingSessionId,
} from "../slices/sessionSlice";
import type { RootState } from "../store";
import {
  buildChatRequest,
  chatRequestNeedsHistory,
} from "../util/buildChatRequest";
import { constructMessages } from "../util/constructMessages";
import {
  buildSessionDelta,
  resetSessionDeltaState,
  saveSessionToCore,
  sessionsWithDeltaBase,
} from "../util/sessionDelta";
import { HistoryNotLoadedError } from "../util/unloadedContext";
import { askSideQuestion } from "./askSideQuestion";
import { commandCallIds } from "./backgroundReports";
import { keepReplacedTurns, undoEdit } from "./editCopy";
import { buildReviewHistory } from "./evaluateToolPolicies";
import { forkSessionThunk } from "./forkSession";
import { findInEarlier } from "./findInUnloaded";
import {
  pendingReveal,
  revealDone,
  revealEarlierMessage,
  revealSearchHit,
} from "./revealHistory";
import { sendSessionInput } from "./sendSessionInput";
import {
  getSession,
  loadLastSession,
  reloadSession,
  restoreWorkspaceSession,
  saveCurrentSession,
} from "./session";
import { streamNormalInput } from "./streamNormalInput";
import { streamResponseThunk } from "./streamResponse";
import { sessionToolCallIds } from "./turnContext";
import {
  afterLoadingHistory,
  cutNeedsHistory,
  deleteMessageSafely,
  EARLIER_CHUNK,
  earlierChunkStart,
  filledHistory,
  hiddenMessageCount,
  loadEarlierHistory,
  startForItem,
} from "./unloadedHistory";
import {
  agentHistory,
  ask,
  fakeCore,
  gate,
  inPart,
  plainHistory,
  readRound,
  say,
  texts,
} from "./unloadedHistory.fixture";

beforeEach(() => {
  resetSessionDeltaState();
  const pending = pendingReveal();
  if (pending) revealDone(pending);
});

const rule = (
  name: string,
  extra: Partial<RuleWithSource>,
): RuleWithSource => ({
  name,
  rule: `Rule ${name}.`,
  source: "rules-block",
  ...extra,
});

const input = (text: string) => ({
  editorState: {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  },
  modifiers: { useCodebase: false, noContext: true },
});

describe("opening a session", () => {
  it("shows a large session in part", async () => {
    const { core, open, shown } = fakeCore(plainHistory());
    await open();
    expect(core.calls).toEqual(["loadOpen"]);
    expect(unloadedEnd(shown())).toBe(14);
    expect(sessionsWithDeltaBase()).toEqual(["s1"]);
  });

  it("falls back to history/load when history/loadOpen is unknown or fails", async () => {
    const history = plainHistory();
    const a = fakeCore(history);
    delete a.messenger.responseHandlers["history/loadOpen"];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await a.open();
    expect(texts(a.shown())).toEqual(texts(history));

    const b = fakeCore(history);
    b.messenger.responseHandlers["history/loadOpen"] = async () => {
      throw new Error("no handler");
    };
    await b.open();
    expect(texts(b.shown())).toEqual(texts(history));
    vi.restoreAllMocks();
  });

  it("reads the whole session for every other reader", async () => {
    const history = plainHistory();
    const { core, messenger, store } = fakeCore(history);
    expect(texts((await getSession(messenger, "s1")).history)).toEqual(
      texts(history),
    );
    await store.dispatch(forkSessionThunk({ sessionId: "s1" }));
    expect(core.calls).not.toContain("loadOpen");
    expect(hasUnloaded(core.saves[0].history)).toBe(false);
    expect(texts(core.saves[0].history)).toEqual(texts(history));
    expect(sessionsWithDeltaBase()).toEqual([]);
  });

  it("reloads a parked session whole", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    await open();
    store.dispatch(switchSession({}));
    core.calls.length = 0;
    await store.dispatch(reloadSession({ sessionId: "s1" }));
    expect(core.calls).toEqual(["load"]);
    expect(hasUnloaded(selectRuntime(store.getState(), "s1")!.history)).toBe(
      false,
    );
  });

  it("opens in part at start-up and from Last Session", async () => {
    const { core, messenger, store, shown } = fakeCore(plainHistory());
    core.disk.workspaceDirectory = "file:///Users/user/workspace1";
    messenger.responses["getWorkspaceDirs"] = [core.disk.workspaceDirectory];
    store.dispatch(newSession({ ...core.disk, history: [] }));
    store.dispatch(setLoadingSessionId("s1"));
    await store.dispatch(restoreWorkspaceSession({ preferredId: "s1" }));
    expect(hasUnloaded(shown())).toBe(true);
    const { sessionId, title, workspaceDirectory } = core.disk;
    messenger.responses["history/list"] = [
      { sessionId, title, workspaceDirectory, dateCreated: "1" },
    ];
    window.workspacePaths = [workspaceDirectory];
    try {
      store.dispatch(newSession());
      await store.dispatch(loadLastSession());
      expect(hasUnloaded(shown())).toBe(true);
    } finally {
      delete window.workspacePaths;
    }
  });

  it("gives no delta base to a session opened whole", async () => {
    const { open } = fakeCore(plainHistory(), { whole: true });
    await open();
    expect(sessionsWithDeltaBase()).toEqual([]);
  });

  it("gives no delta base to a load that was dropped", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    const g = gate();
    core.holdOpen = g.held;
    const loading = open();
    store.dispatch(newSession());
    g.release();
    await loading;
    expect(store.getState().session.id).not.toBe("s1");
    expect(sessionsWithDeltaBase()).toEqual([]);
  });

  it("the first delta after opening keeps core's fields and sends no stub", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    core.disk.status = "done";
    core.disk.agent = "reviewer";
    await open();
    await store.dispatch(
      saveCurrentSession({ openNewSession: false, generateTitle: false }),
    );
    expect(core.deltas).toHaveLength(1);
    expect(core.deltas[0].baseRev).toBe("r1");
    expect(core.deltas[0].unset ?? []).not.toContain("status");
    expect(core.deltas[0].unset ?? []).not.toContain("agent");
    expect(hasUnloaded(core.deltas[0].items.map((d) => d.item))).toBe(false);
  });

  it("sends the whole session when a stub moved", async () => {
    const { core, messenger, store, open } = fakeCore(plainHistory());
    await open();
    const { history } = store.getState().session;
    const moved = { ...core.disk, history: [ask("n", "new"), ...history] };
    expect(buildSessionDelta(moved)).toBeUndefined();
    await saveSessionToCore(messenger, moved);
    expect(core.deltas).toHaveLength(0);
    expect(core.saves).toHaveLength(1);
  });

  it("opens whole when a rule needs the content of earlier results", async () => {
    const rules = [rule("css", { globs: "**/*.css", regex: "contents" })];
    const { core, open, shown } = fakeCore(agentHistory(), { rules });
    await open();
    expect(core.calls).toEqual(["loadOpen", "load"]);
    expect(hasUnloaded(shown())).toBe(false);
  });
});

describe("the request built from a session opened in part", () => {
  const rules = [
    rule("always", { alwaysApply: true }),
    rule("css", { globs: "**/*.css" }),
    rule("py", { globs: "**/*.py" }),
    rule("ts", { globs: "**/*.ts" }),
    rule("rs", { globs: "**/*.rs" }),
  ];

  async function both(history: ChatHistoryItem[], withRules = rules) {
    const whole = fakeCore(history, { rules: withRules, whole: true });
    const part = fakeCore(history, { rules: withRules });
    await whole.open();
    await part.open();
    expect(hasUnloaded(part.shown())).toBe(true);
    return { whole, part };
  }
  const built = (state: RootState) => {
    const r = buildChatRequest(state, state.session.history, 0);
    return JSON.stringify({
      messages: r.messages,
      appliedRules: r.appliedRules,
      appliedRuleIndex: r.appliedRuleIndex,
      userTurns: r.userTurns,
      options: r.completionOptions,
    });
  };

  it("is byte for byte the request of the whole session", async () => {
    const { whole, part } = await both(agentHistory());
    const expected = built(whole.store.getState());
    expect(expected).toContain("Rule css.");
    expect(expected).toContain("Rule py.");
    expect(expected).toContain("Do not touch vendor.");
    expect(expected).toContain('"resultId":"r13"');
    expect(built(part.store.getState())).toBe(expected);
  });

  it("stays the same after another compaction", async () => {
    const history = agentHistory();
    const { whole, part } = await both(history);
    for (const side of [whole, part]) {
      side.store.dispatch(
        applyPreparedSummary({ index: history.length - 7, summary: "Again." }),
      );
    }
    expect(built(part.store.getState())).toBe(built(whole.store.getState()));
  });

  it("matches for cancelled, failed, removed and repeated calls", () => {
    const history: ChatHistoryItem[] = [
      ask("u0", "go"),
      ...readRound("a", "a.css", "x", { status: "canceled" }),
      ...readRound("b", "b.py", "```ts b.ts\n```", { status: "errored" }),
      ...readRound("c", "c.rs", "x", { output: undefined }),
      ...readRound("d", "d.go").map((item) => ({
        ...item,
        removedByUser: { turn: true },
      })),
      ...readRound("e", "e.rb", "x", {
        toolCall: {
          id: "e",
          type: "function",
          function: { name: "run_terminal_command", arguments: "{}" },
        },
      }),
      { ...say("s", "sum."), conversationSummary: "S" },
      ask("u1", "next"),
      ...readRound("f", "f.go"),
    ];
    const many = ["css", "py", "ts", "rs", "go", "rb"].map((ext) =>
      rule(ext, { globs: `**/*.${ext}` }),
    );
    const part = inPart(history).history;
    expect(hasUnloaded(part)).toBe(true);
    expect(constructMessages(part, "sys", many, {})).toEqual(
      constructMessages(history, "sys", many, {}),
    );
  });

  it("gives the reviewer and the command reports the same calls", () => {
    const history = agentHistory(20, 18);
    const flagged = readRound("cmd", "x", "[Security notice: careful]\n\nhi");
    const call = flagged[0].toolCallStates![0].toolCall;
    call.function.name = "run_terminal_command";
    history.splice(60, 0, ...flagged);
    const part = inPart(history).history;
    expect(buildReviewHistory(part).toolCalls.slice(-30)).toEqual(
      buildReviewHistory(history).toolCalls.slice(-30),
    );
    expect(buildReviewHistory(part).userMessages).toEqual(
      buildReviewHistory(history).userMessages,
    );
    expect(sessionToolCallIds(part)).toEqual(sessionToolCallIds(history));
    expect(commandCallIds(part)).toEqual(commandCallIds(history));
  });

  it("is refused while an item it sends is not loaded", async () => {
    const { store, open } = fakeCore(plainHistory());
    await open();
    store.dispatch(deleteCompaction(15));
    expect(chatRequestNeedsHistory(store.getState())).toBe(true);
    expect(() => buildChatRequest(store.getState())).toThrow(
      HistoryNotLoadedError,
    );
  });

  it("is recovered before the request goes out", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    store.dispatch(deleteCompaction(15));
    await store.dispatch(streamNormalInput({}));
    expect(hasUnloaded(shown())).toBe(false);
    expect(JSON.stringify(core.requests[0])).toContain("answer 0.");
  });

  it("sends nothing when the items cannot be recovered", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    await open();
    store.dispatch(deleteCompaction(15));
    core.failRange = true;
    await store.dispatch(streamResponseThunk(input("hello")));
    expect(core.requests).toHaveLength(0);
    expect(core.toasts[0]).toContain("The disk is gone.");
    expect(store.getState().session.queuedMessages).toHaveLength(1);
    expect(store.getState().session.history).toHaveLength(20);
  });

  it("is recovered for a side question too", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    await open();
    store.dispatch(deleteCompaction(15));
    await store.dispatch(askSideQuestion({ question: "why?" }));
    expect(JSON.stringify(core.requests[0])).toContain("answer 0.");
  });

  it("an ordinary turn leaves the earlier messages on disk", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    await store.dispatch(streamResponseThunk(input("hello")));
    expect(core.requests).toHaveLength(1);
    expect(core.ranges).toHaveLength(0);
    expect(hasUnloaded(shown())).toBe(true);
  });
});

describe("loading earlier messages", () => {
  it("fills a range and leaves the rest", async () => {
    const history = plainHistory();
    const { core, store, open, shown } = fakeCore(history);
    await open();
    await store.dispatch(loadEarlierHistory(8));
    expect(core.ranges).toEqual([{ from: 9, to: 14 }]);
    expect(unloadedEnd(shown())).toBe(8);
    expect(shown().slice(8)).toEqual(history.slice(8));
  });

  it("prepares them as opening the whole session does", async () => {
    const history = plainHistory();
    const [running] = readRound("r", "r.ts", "x", { status: "calling" });
    const [writing] = readRound("w", "w.ts", "x", { status: "generating" });
    const [waiting] = readRound("q", "q.ts", "x", {
      status: "generated",
      askTimer: { startedAt: 1, seconds: 5, proposed: "allow" },
    });
    history[1] = {
      ...running,
      promptLogs: [
        {
          modelTitle: "m",
          modelProvider: "p",
          prompt: "old prompt",
          completion: "c",
        },
      ],
    };
    history[3] = writing;
    history[5] = waiting;
    history[19] = {
      ...history[19],
      promptLogs: [
        {
          modelTitle: "m",
          modelProvider: "p",
          prompt: "new prompt",
          completion: "c",
        },
      ],
    };
    const whole = fakeCore(history, { whole: true });
    await whole.open();

    // Core keeps such calls loaded; the stubs here stand for them anyway
    const part = fakeCore(history);
    part.messenger.responseHandlers["history/loadOpen"] = async () => ({
      session: { ...part.core.disk, history: inPart(plainHistory()).history },
      rev: null,
      from: 15,
    });
    await part.open();
    await part.store.dispatch(loadEarlierHistory());
    expect(part.shown()[1].toolCallStates![0].status).toBe("errored");
    expect(part.shown()[5].toolCallStates![0].askTimer).toBeUndefined();
    expect(part.shown().slice(0, 15)).toEqual(whole.shown().slice(0, 15));
  });

  it("fails loudly and changes nothing", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    const before = shown();
    core.failRange = true;
    await expect(store.dispatch(loadEarlierHistory())).rejects.toThrow(
      "Earlier messages could not be loaded. The disk is gone.",
    );
    expect(shown()).toBe(before);
  });

  it("refuses a short answer", async () => {
    const { messenger, store, open } = fakeCore(plainHistory());
    await open();
    messenger.responseHandlers["history/loadRange"] = async () => ({
      sessionId: "s1",
      from: 0,
      to: 0,
      length: 0,
      items: [],
      checkpoints: [],
    });
    await expect(store.dispatch(loadEarlierHistory())).rejects.toThrow(
      "could not be loaded",
    );
  });

  it("reads once for two callers", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    await open();
    await Promise.all([
      store.dispatch(loadEarlierHistory()),
      store.dispatch(loadEarlierHistory()),
    ]);
    expect(core.ranges).toHaveLength(1);
  });

  it("fills the session that asked, also after it left the screen", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    const g = gate();
    core.hold = g.held;
    const loading = store.dispatch(loadEarlierHistory());
    await Promise.resolve();
    await Promise.resolve();
    store.dispatch(
      switchSession({
        load: {
          ...core.disk,
          sessionId: "s2",
          history: inPart(plainHistory(), "s2").history,
        },
      }),
    );
    g.release();
    await loading;
    expect(hasUnloaded(shown())).toBe(true);
    expect(hasUnloaded(selectRuntime(store.getState(), "s1")!.history)).toBe(
      false,
    );
  });

  it("does not fill a stub that is another one now", async () => {
    const { store, open, shown } = fakeCore(plainHistory());
    await open();
    store.dispatch(
      fillHistoryRange({ from: 1, items: [say("x", "other")], keys: ["nope"] }),
    );
    expect(shown()[1].historyUnloaded).toBe(true);
  });

  it("loads back to the previous summary, or one chunk", () => {
    const long = plainHistory(400, 701);
    expect(earlierChunkStart(inPart(long).history)).toBe(500);
    long[601] = { ...long[601], conversationSummary: "older" };
    const part = inPart(long).history;
    expect(earlierChunkStart(part)).toBe(601);
    expect(earlierChunkStart(part, 150)).toBe(0);
    expect(earlierChunkStart(part, 210)).toBe(0);
    expect(600 - earlierChunkStart(part, 600)).toBeLessThanOrEqual(
      EARLIER_CHUNK,
    );
    expect(hiddenMessageCount(part)).toBe(700);
    expect(startForItem(part, 301)).toBe(294);
    expect(startForItem(part, 5)).toBe(0);
  });
});

describe("copies of the open session", () => {
  it("a fork takes the whole history", async () => {
    const history = plainHistory();
    const { core, store, open, shown } = fakeCore(history);
    await open();
    const id = await store.dispatch(forkSessionThunk({})).unwrap();
    const fork = core.saves.find((s) => s.sessionId === id)!;
    expect(hasUnloaded(fork.history)).toBe(false);
    expect(texts(fork.history)).toEqual(texts(history));
    expect(texts(shown())).toEqual(texts(history));
  });

  it("a fork from an earlier message takes it too", async () => {
    const history = plainHistory();
    const { core, store, open } = fakeCore(history);
    await open();
    const id = await store.dispatch(forkSessionThunk({ upTo: 17 })).unwrap();
    const fork = core.saves.find((s) => s.sessionId === id)!;
    expect(texts(fork.history)).toEqual(texts(history.slice(0, 18)));
  });

  it("no fork is made when the history cannot be read", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    await open();
    core.failRange = true;
    expect(await store.dispatch(forkSessionThunk({})).unwrap()).toBeUndefined();
    expect(core.saves).toHaveLength(0);
    expect(store.getState().session.id).toBe("s1");
    expect(core.toasts).toHaveLength(1);
  });

  it("the copy kept before an edit, and after its undo, is whole", async () => {
    const history = plainHistory();
    const { core, store, open, shown } = fakeCore(history);
    await open();
    await store.dispatch(keepReplacedTurns({ index: 18, before: shown() }));
    expect(texts(core.saves[0].history)).toEqual(texts(history));
    expect(store.getState().session.editUndo?.saved).toBe("saved");
    expect(hasUnloaded(store.getState().session.editUndo!.before)).toBe(false);
    // The open chat itself stays as it was
    expect(hasUnloaded(shown())).toBe(true);

    await store.dispatch(undoEdit());
    const undone = core.saves.find((s) => s.title.endsWith("(undone edit)"))!;
    expect(texts(undone.history)).toEqual(texts(history));
  });

  it("says the copy was not kept when it cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    core.failRange = true;
    await store.dispatch(keepReplacedTurns({ index: 18, before: shown() }));
    expect(core.saves).toHaveLength(0);
    expect(store.getState().session.editUndo?.saved).toBe("failed");
    vi.restoreAllMocks();
  });

  it("fills a history for export without touching the store", async () => {
    const history = plainHistory();
    const { messenger, open, shown } = fakeCore(history);
    await open();
    expect(texts(await filledHistory(messenger, "s1", shown()))).toEqual(
      texts(history),
    );
    expect(hasUnloaded(shown())).toBe(true);
  });
});

describe("changes that bring earlier messages back", () => {
  function deleteHook(ctx: ReturnType<typeof fakeCore>) {
    const wrapper = ({ children }: PropsWithChildren) =>
      createElement(
        IdeMessengerProvider as any,
        { messenger: ctx.messenger },
        createElement(Provider as any, { store: ctx.store }, children),
      );
    return renderHook(() => useDeleteCompaction(), { wrapper }).result;
  }

  it("deleting the summary loads them before anything is deleted", async () => {
    const history = plainHistory();
    const ctx = fakeCore(history);
    await ctx.open();
    ctx.core.calls.length = 0;
    const hook = deleteHook(ctx);
    await act(async () => {
      await hook.current(15);
    });
    expect(ctx.core.calls.slice(0, 2)).toEqual([
      "loadRange",
      "deleteCompaction",
    ]);
    expect(hasUnloaded(ctx.shown())).toBe(false);
    expect(ctx.shown()[15].conversationSummary).toBeUndefined();
    expect(texts(ctx.shown())).toEqual(texts(history));
  });

  it("keeps the summary when they cannot be loaded", async () => {
    const ctx = fakeCore(plainHistory());
    await ctx.open();
    ctx.core.failRange = true;
    const hook = deleteHook(ctx);
    await act(async () => {
      await hook.current(15);
    });
    expect(ctx.core.calls).not.toContain("deleteCompaction");
    expect(ctx.shown()[15].conversationSummary).toBe("The summary.");
    expect(ctx.core.toasts[0]).toContain("was not changed");
  });

  it("deleting a later summary leaves them on disk", async () => {
    const ctx = fakeCore(plainHistory());
    await ctx.open();
    ctx.store.dispatch(applyPreparedSummary({ index: 17, summary: "Later." }));
    const hook = deleteHook(ctx);
    act(() => {
      void hook.current(17);
    });
    expect(ctx.shown()[17].conversationSummary).toBeUndefined();
    expect(ctx.core.ranges).toHaveLength(0);
  });

  it("editing an earlier message loads them, then rewinds", async () => {
    const history = plainHistory();
    const { core, store, open, shown } = fakeCore(history);
    await open();
    expect(
      store.dispatch(sendSessionInput("s1", { ...input("again"), index: 6 })),
    ).toBe("sent");
    await vi.waitFor(() => expect(core.requests).toHaveLength(1));
    expect(hasUnloaded(shown())).toBe(false);
    expect(texts(shown().slice(0, 6))).toEqual(texts(history.slice(0, 6)));
    expect(JSON.stringify(core.requests[0])).toContain("answer 2.");
    const copy = core.saves.find((s) => s.sessionId !== "s1")!;
    expect(texts(copy.history)).toEqual(texts(history));
  });

  it("an edit that cannot load them changes nothing", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    const before = shown();
    core.failRange = true;
    store.dispatch(sendSessionInput("s1", { ...input("again"), index: 6 }));
    await vi.waitFor(() => expect(core.toasts).toHaveLength(1));
    expect(shown()).toBe(before);
    expect(core.saves).toHaveLength(0);
  });

  it("resending an earlier message by another path loads them too", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    await store.dispatch(streamResponseThunk({ ...input("again"), index: 4 }));
    expect(hasUnloaded(shown())).toBe(false);
    expect(JSON.stringify(core.requests[0])).toContain("answer 1.");
  });

  it("trimming and deleting load them only when needed", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory());
    await open();
    expect(cutNeedsHistory(store.getState(), 17)).toBe(false);
    expect(cutNeedsHistory(store.getState(), 14)).toBe(true);
    expect(store.dispatch(deleteMessageSafely(19))).toBe(true);
    expect(core.ranges).toHaveLength(0);

    const change = vi.fn();
    core.failRange = true;
    expect(
      await store.dispatch(
        afterLoadingHistory((s) => cutNeedsHistory(s, 14), change),
      ),
    ).toBe(false);
    expect(change).not.toHaveBeenCalled();

    core.failRange = false;
    expect(await store.dispatch(deleteMessageSafely(15))).toBe(true);
    expect(hasUnloaded(shown())).toBe(false);
    expect(shown()).toHaveLength(16);
  });
});

describe("a search hit among earlier messages", () => {
  it("loads from a little before it and asks the chat to show it", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory(100, 181));
    await open();
    expect(await store.dispatch(revealSearchHit("s1", 61))).toBe(true);
    expect(core.ranges).toEqual([{ from: 55, to: 180 }]);
    expect(shown()[61].message.content).toBe("answer 30.");
    expect(pendingReveal()).toMatchObject({ sessionId: "s1", index: 61 });
  });

  it("leaves a hit that is already shown alone", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    await open();
    expect(await store.dispatch(revealSearchHit("s1", 17))).toBe(false);
    expect(core.ranges).toHaveLength(0);
    expect(pendingReveal()).toBeUndefined();
  });

  it("says so when it cannot be loaded", async () => {
    const { core, store, open } = fakeCore(plainHistory());
    await open();
    core.failRange = true;
    expect(await store.dispatch(revealSearchHit("s1", 3))).toBe(false);
    expect(core.toasts[0]).toContain("latest messages");
  });

  it("lands only the later of two jumps", async () => {
    const { core, store, open } = fakeCore(plainHistory(100, 181));
    await open();
    const g = gate();
    core.hold = g.held;
    const first = store.dispatch(revealSearchHit("s1", 61));
    const second = store.dispatch(revealSearchHit("s1", 121));
    g.release();
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(pendingReveal()).toMatchObject({ index: 121 });

    // A later hit that is already shown drops the earlier jump too
    const h = gate();
    core.hold = h.held;
    const third = store.dispatch(revealSearchHit("s1", 31));
    expect(pendingReveal()).toBeUndefined();
    expect(await store.dispatch(revealSearchHit("s1", 185))).toBe(false);
    h.release();
    expect(await third).toBe(false);
    expect(pendingReveal()).toBeUndefined();
  });
});

describe("find in earlier messages", () => {
  function withNeedles() {
    const history = agentHistory(12, 10);
    history[6] = ask("u1", "where is the needle");
    // Sent with the message but not shown in it
    history[12] = {
      ...ask("u2", "/review"),
      message: { role: "user", content: "Look for every needle." },
    };
    history[17] = say("a2", "The Needle is here.");
    history[29] = say("a4", "another needle");
    return history;
  }

  it("finds them without loading them", async () => {
    const { core, store, open, shown } = fakeCore(withNeedles());
    await open();
    const before = shown();
    expect(await store.dispatch(findInEarlier({ query: "needle" }))).toEqual({
      end: unloadedEnd(before),
      matches: [6, 17, 29],
    });
    expect(
      (
        await store.dispatch(
          findInEarlier({ query: "Needle", caseSensitive: true }),
        )
      )?.matches,
    ).toEqual([17]);
    expect(shown()).toBe(before);
    expect(core.ranges).toHaveLength(0);
  });

  it("asks core only about messages with text", async () => {
    const history = withNeedles();
    const { messenger, store, open } = fakeCore(history);
    await open();
    const asked: string[] = [];
    const answer = messenger.responseHandlers["history/loadRange"]!;
    messenger.responseHandlers["history/loadRange"] = async (data) => {
      for (const h of data.expect ?? []) {
        if (h) asked.push(history[h.index].message.role);
      }
      return answer(data);
    };
    await store.dispatch(findInEarlier({ query: "needle" }));
    expect(new Set(asked)).toEqual(new Set(["assistant"]));
  });

  it("fails loudly, and says when core cannot search", async () => {
    const { core, store, open } = fakeCore(withNeedles());
    await open();
    core.failFind = true;
    await expect(
      store.dispatch(findInEarlier({ query: "needle" })),
    ).rejects.toThrow("The disk is gone.");
    core.noFind = true;
    expect(
      await store.dispatch(findInEarlier({ query: "needle" })),
    ).toBeUndefined();
  });

  it("going to a match loads from a little before it", async () => {
    const { core, store, open, shown } = fakeCore(plainHistory(100, 181));
    await open();
    core.failRange = true;
    await expect(store.dispatch(revealEarlierMessage(101))).rejects.toThrow(
      "The disk is gone.",
    );
    core.failRange = false;
    expect(await store.dispatch(revealEarlierMessage(101))).toBe(true);
    expect(unloadedEnd(shown())).toBe(94);
    expect(pendingReveal()).toMatchObject({ sessionId: "s1", index: 101 });
  });
});
