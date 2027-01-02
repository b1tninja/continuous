/**
 * First slice of session checkpoints: replay keeps item offsets, a save
 * keeps a summary without decoding the whole log, `loadRange` returns a
 * slice, and a conversation summary is a checkpoint marker.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { v4 as uuidv4 } from "uuid";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatHistoryItem, Session } from "../index.js";
import { MAX_TOOL_CALLS } from "../tools/permissions/auto/prompt.js";

import { HistoryManager } from "./history.js";
import { CHECKPOINT_TOOL_NAMES, checkpointIndex } from "./historyCheckpoint.js";
import { resultIdsByCallId } from "./historyIndex.js";
import { openSessionForChat, readRangeForChat } from "./openSessionHandler.js";
import {
  getSessionBlobFolderPath,
  getSessionFilePath,
  getSessionLogFilePath,
  getSessionsFolderPath,
} from "./paths.js";
import { BLOB_THRESHOLD_CHARS } from "./sessionBlobs.js";
import { closeSession, openSessions } from "./sessionLeases.js";
import { replaySessionLog, SessionLogWriter } from "./sessionLog.js";
import { searchSessions } from "./sessionSearch.js";
import { handleOf, hasUnloaded } from "./unloadedHistory.js";
import { REVIEWED_CALLS } from "./unloadedHistoryOpen.js";
import {
  UNLOADED_NOT_READ,
  UNLOADED_NOT_SAVED,
} from "./unloadedHistoryStore.js";
import {
  checkpointsOfHistory,
  decodeReplayRange,
  partialHistoryForOpen,
  summaryOfEncodedItem,
} from "./sessionRange.js";

function user(text: string): ChatHistoryItem {
  return { message: { role: "user", content: text }, contextItems: [] };
}

function assistant(text: string): ChatHistoryItem {
  return { message: { role: "assistant", content: text }, contextItems: [] };
}

function big(seed: string, chars = BLOB_THRESHOLD_CHARS + 1000): string {
  let s = "";
  for (let i = 0; s.length < chars; i++) s += `${seed} line ${i}\n`;
  return s;
}

function session(history: ChatHistoryItem[]): Session {
  return {
    sessionId: uuidv4(),
    title: "Checkpoints",
    workspaceDirectory: "/ws",
    history,
  };
}

function logManager(): HistoryManager {
  const m = new HistoryManager();
  m.setSessionLog(true);
  return m;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("replay index", () => {
  it("records the byte offset of each item's newest line", () => {
    const header =
      '{"t":"header","format":"continuous-session","v":1,"sessionId":"x"}\n';
    const first =
      '{"t":"item","i":0,"v":{"message":{"role":"user","content":"a"},"contextItems":[]}}\n';
    const second =
      '{"t":"item","i":1,"v":{"message":{"role":"assistant","content":"b"},"contextItems":[]}}\n';
    const replaced =
      '{"t":"item","i":0,"v":{"message":{"role":"user","content":"A"},"contextItems":[]}}\n';
    const text = header + first + second + replaced;
    const r = replaySessionLog(text);
    expect("reason" in r).toBe(false);
    if ("reason" in r) return;
    expect(r.itemOffsets).toHaveLength(2);
    expect(r.itemOffsets[0]).toBe(Buffer.byteLength(header + first + second));
    expect(r.itemOffsets[1]).toBe(Buffer.byteLength(header + first));
    expect(text.slice(r.itemOffsets[0]).startsWith('{"t":"item","i":0')).toBe(
      true,
    );
  });

  it("drops offsets and checkpoints past a trunc", () => {
    const text =
      '{"t":"header","format":"continuous-session","v":1,"sessionId":"x"}\n' +
      '{"t":"item","i":0,"v":{"message":{"role":"user","content":"a"},"contextItems":[]}}\n' +
      '{"t":"item","i":1,"v":{"message":{"role":"assistant","content":"b"},"contextItems":[],"conversationSummary":"sum","conversationSummaryHistoryLength":2}}\n' +
      '{"t":"trunc","n":1}\n';
    const r = replaySessionLog(text);
    expect("reason" in r).toBe(false);
    if ("reason" in r) return;
    expect(r.items).toHaveLength(1);
    expect(r.itemOffsets).toHaveLength(1);
    expect(r.checkpoints).toEqual([]);
  });

  it("treats a conversation summary as a checkpoint and keeps the turns", () => {
    const text =
      '{"t":"header","format":"continuous-session","v":1,"sessionId":"x"}\n' +
      '{"t":"item","i":0,"v":{"message":{"role":"user","content":"a"},"contextItems":[]}}\n' +
      '{"t":"item","i":1,"v":{"message":{"role":"assistant","content":"b"},"contextItems":[],"conversationSummary":"what happened","conversationSummaryHistoryLength":2}}\n' +
      '{"t":"item","i":2,"v":{"message":{"role":"user","content":"c"},"contextItems":[]}}\n';
    const r = replaySessionLog(text);
    expect("reason" in r).toBe(false);
    if ("reason" in r) return;
    expect(r.items).toHaveLength(3);
    expect(r.checkpoints).toEqual([{ index: 1, historyLength: 2 }]);
  });
});

describe("summaries without decoding every blob", () => {
  it("reads a summary and leaves other blobs unread", () => {
    const seen: string[] = [];
    const item = {
      message: { role: "assistant", content: "b" },
      contextItems: [],
      conversationSummary: { $blob: "a".repeat(64), n: 20 },
      conversationSummaryHistoryLength: 4,
      toolCallStates: [
        { output: [{ content: { $blob: "b".repeat(64), n: 20 } }] },
      ],
    };
    const summary = summaryOfEncodedItem(item, (hash) => {
      seen.push(hash);
      return hash === "a".repeat(64) ? "the summary text" : "SHOULD NOT READ";
    });
    expect(summary).toEqual({
      conversationSummary: "the summary text",
      conversationSummaryHistoryLength: 4,
    });
    expect(seen).toEqual(["a".repeat(64)]);
  });
});

describe("save keeps a summary without a full decode", () => {
  it("restores a summary a stale log save left out, even if other blobs are gone", async () => {
    const m = logManager();
    const output = big("tool-out");
    const s = session([
      user("hello"),
      {
        message: { role: "assistant", content: "hi" },
        contextItems: [],
        conversationSummary: "The summary.",
        conversationSummaryHistoryLength: 2,
      },
      {
        message: {
          role: "assistant",
          content: "",
          toolCalls: [
            {
              id: "c1",
              type: "function",
              function: { name: "read_file", arguments: "{}" },
            },
          ],
        },
        contextItems: [],
        toolCallStates: [
          {
            toolCallId: "c1",
            toolCall: {
              id: "c1",
              type: "function",
              function: { name: "read_file", arguments: "{}" },
            },
            status: "done",
            parsedArgs: {},
            output: [{ name: "a.ts", description: "file", content: output }],
          },
        ],
      } as ChatHistoryItem,
      {
        message: { role: "tool", content: output, toolCallId: "c1" },
        contextItems: [],
      },
    ]);
    m.save(s);
    await m.flush(s.sessionId);
    const blobs = getSessionBlobFolderPath(s.sessionId);
    expect(fs.existsSync(blobs)).toBe(true);
    fs.rmSync(blobs, { recursive: true, force: true });

    m.save({
      ...s,
      history: s.history.map((item) => {
        const {
          conversationSummary: _s,
          conversationSummaryHistoryLength: _n,
          ...rest
        } = item;
        return rest;
      }),
    });
    await m.flush(s.sessionId);

    const replay = replaySessionLog(
      fs.readFileSync(getSessionLogFilePath(s.sessionId), "utf8"),
    );
    expect("reason" in replay).toBe(false);
    if ("reason" in replay) return;
    expect((replay.items[1] as ChatHistoryItem).conversationSummary).toBe(
      "The summary.",
    );
    expect(replay.checkpoints).toEqual([{ index: 1, historyLength: 2 }]);
    m.delete(s.sessionId);
  });
});

describe("history/loadRange", () => {
  it("returns items [from, to) of a log and the session length", async () => {
    const m = logManager();
    const s = session([
      user("one"),
      assistant("two"),
      { ...user("three"), conversationSummary: "so far" },
      assistant("four"),
    ]);
    m.save(s);
    await m.flush(s.sessionId);

    const range = m.loadRange(s.sessionId, 1, 3);
    expect(range).toMatchObject({
      sessionId: s.sessionId,
      from: 1,
      to: 3,
      length: 4,
    });
    expect(range.items.map((item) => item.message.content)).toEqual([
      "two",
      "three",
    ]);
    expect(range.checkpoints).toEqual([{ index: 2 }]);
    expect(m.load(s.sessionId).history).toHaveLength(4);
    m.delete(s.sessionId);
  });

  it("slices a legacy .json session the same way", () => {
    const m = new HistoryManager();
    const s = session([user("one"), assistant("two"), user("three")]);
    m.save(s);
    const range = m.loadRange(s.sessionId, 0, 2);
    expect(range.length).toBe(3);
    expect(range.items.map((item) => item.message.content)).toEqual([
      "one",
      "two",
    ]);
    m.delete(s.sessionId);
  });

  it("a stale .json save does not strip a summary the file already holds", () => {
    const m = new HistoryManager();
    const s = session([
      user("hello"),
      {
        ...assistant("hi"),
        conversationSummary: "The summary.",
        conversationSummaryHistoryLength: 2,
      },
    ]);
    m.save(s);
    m.save({
      ...s,
      history: s.history.map((item) => {
        const {
          conversationSummary: _s,
          conversationSummaryHistoryLength: _n,
          ...rest
        } = item;
        return rest;
      }),
    });
    expect(m.load(s.sessionId).history[1].conversationSummary).toBe(
      "The summary.",
    );
    m.delete(s.sessionId);
  });

  it("decodes only the requested range of a blob-backed log", async () => {
    const m = logManager();
    const early = big("early");
    const late = big("late");
    const s = session([
      user("start"),
      assistant(early),
      user("mid"),
      assistant(late),
    ]);
    m.save(s);
    await m.flush(s.sessionId);
    const range = m.loadRange(s.sessionId, 2, 4);
    expect(range.items[0].message.content).toBe("mid");
    expect(range.items[1].message.content).toBe(late);
    m.delete(s.sessionId);
  });
});

describe("checkpointsOfHistory", () => {
  it("lists every item that holds a summary", () => {
    expect(
      checkpointsOfHistory([
        user("a"),
        { ...assistant("b"), conversationSummary: "s1" },
        user("c"),
        {
          ...assistant("d"),
          conversationSummary: "s2",
          conversationSummaryHistoryLength: 4,
        },
      ]),
    ).toEqual([{ index: 1 }, { index: 3, historyLength: 4 }]);
  });
});

describe("decodeReplayRange", () => {
  it("does not read blobs of items outside the range", () => {
    const header =
      '{"t":"header","format":"continuous-session","v":1,"sessionId":"x"}\n';
    const earlyHash = "c".repeat(64);
    const lateHash = "d".repeat(64);
    const text =
      header +
      `{"t":"item","i":0,"v":{"message":{"role":"assistant","content":{"$blob":"${earlyHash}","n":8}},"contextItems":[]}}\n` +
      `{"t":"item","i":1,"v":{"message":{"role":"user","content":"keep"},"contextItems":[]}}\n` +
      `{"t":"item","i":2,"v":{"message":{"role":"assistant","content":{"$blob":"${lateHash}","n":8}},"contextItems":[]}}\n`;
    const r = replaySessionLog(text);
    expect("reason" in r).toBe(false);
    if ("reason" in r) return;
    const seen: string[] = [];
    const items = decodeReplayRange(
      r,
      (hash) => {
        seen.push(hash);
        return hash === lateHash ? "late text" : "early text";
      },
      1,
      3,
    );
    expect(items.map((item) => item.message.content)).toEqual([
      "keep",
      "late text",
    ]);
    expect(seen).toEqual([lateHash]);
  });
});

describe("opening from a checkpoint", () => {
  it("leaves a short session whole", () => {
    const history = [
      user("one"),
      { ...assistant("two"), conversationSummary: "so far" },
      assistant("three"),
    ];
    expect(partialHistoryForOpen(history)).toEqual({ history, from: 0 });
  });

  it("opens a long old session from its newest summary and keeps the person's earlier messages", () => {
    const history: ChatHistoryItem[] = [];
    for (let i = 0; i < 90; i++) {
      history.push(i % 2 === 0 ? user(`u${i}`) : assistant(`a${i}`));
    }
    history[80] = {
      ...history[80],
      conversationSummary: "checkpoint",
    };
    const opened = partialHistoryForOpen(history);
    expect(opened.from).toBe(80);
    expect(opened.history).toHaveLength(90);
    expect(opened.history[1].historyUnloaded).toBe(true);
    expect(opened.history[0].message.content).toBe("u0");
    expect(opened.history[81].message.content).toBe("a81");
    expect(opened.history[80].conversationSummary).toBe("checkpoint");
  });

  it("loadOpen returns the tail, and a save of those stubs does not drop the prefix", async () => {
    const m = logManager();
    const history: ChatHistoryItem[] = [];
    for (let i = 0; i < 90; i++) {
      history.push(i % 2 === 0 ? user(`u${i}`) : assistant(`a${i}`));
    }
    history[80] = { ...assistant("summary turn"), conversationSummary: "kept" };
    const s = session(history);
    m.save(s);
    await m.flush(s.sessionId);

    const opened = m.loadOpen(s.sessionId);
    expect(opened.from).toBe(80);
    expect(opened.session.history[1].historyUnloaded).toBe(true);
    expect(opened.session.history[0].message.content).toBe("u0");
    expect(opened.rev).toBeTruthy();

    m.save(opened.session);
    await m.flush(s.sessionId);
    const again = m.load(s.sessionId);
    expect(again.history).toHaveLength(90);
    expect(again.history[1].message.content).toBe("a1");
    expect(again.history[80].conversationSummary).toBe("kept");
    m.delete(s.sessionId);
  });
});

/** `n` alternating turns with a summary on item `at`. */
function longHistory(n = 100, at = 91): ChatHistoryItem[] {
  const history: ChatHistoryItem[] = [];
  for (let i = 0; i < n; i++) {
    history.push(i % 2 === 0 ? user(`u${i}`) : assistant(`a${i}`));
  }
  history[at] = { ...history[at], conversationSummary: "kept" };
  return history;
}

function toolRound(
  id: string,
  output: string,
  extra: {
    name?: string;
    args?: Record<string, unknown>;
    status?: string;
    uri?: string;
    outStatus?: string;
  } = {},
): ChatHistoryItem[] {
  const args = extra.args ?? { filepath: `src/${id}.ts` };
  const toolCall = {
    id,
    type: "function" as const,
    function: {
      name: extra.name ?? "read_file",
      arguments: JSON.stringify(args),
    },
  };
  return [
    {
      message: { role: "assistant", content: "", toolCalls: [toolCall] },
      contextItems: [],
      toolCallStates: [
        {
          toolCallId: id,
          toolCall,
          status: extra.status ?? "done",
          parsedArgs: args,
          output: [
            {
              name: "Terminal",
              description: "file",
              content: output,
              ...(extra.uri && { uri: { type: "file", value: extra.uri } }),
              ...(extra.outStatus && { status: extra.outStatus }),
            },
          ],
        },
      ],
    } as ChatHistoryItem,
    {
      message: { role: "tool", content: output, toolCallId: id },
      contextItems: [],
    },
  ];
}

const logLine = (rec: unknown) => `${JSON.stringify(rec)}\n`;
const onDisk = (id: string) =>
  new HistoryManager().loadWithStatus(id, { markOpen: false }).session.history;
const texts = (history: ChatHistoryItem[]) =>
  history.map((item) => item.message.content);

async function opened(history = longHistory()) {
  const m = logManager();
  const s = session(history);
  m.save(s);
  await m.flush();
  const o = m.loadOpen(s.sessionId);
  expect(o.from).toBeGreaterThan(0);
  const copies: string[] = [];
  m.onSessionDiverged((e) => copies.push(e.copyId));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const file = getSessionLogFilePath(s.sessionId);
  return { m, s, o, copies, file };
}

const handles = (history: ChatHistoryItem[]) =>
  history.map((item) => handleOf(item) ?? null);

describe("loadOpen", () => {
  it("does not mark the session open", async () => {
    const { m, s } = await opened();
    closeSession(s.sessionId);
    m.loadOpen(s.sessionId);
    expect(openSessions().has(s.sessionId)).toBe(false);
  });

  it("tells the person about a damaged file and a newer format", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const m = logManager();
    const toasts: string[] = [];
    const toast = (_type: string, text: string) => toasts.push(text);

    const damaged = uuidv4();
    fs.writeFileSync(getSessionFilePath(damaged), "{broken");
    const a = openSessionForChat(m, damaged, toast);
    expect(a.session.history).toEqual([]);
    expect(Object.keys(a).sort()).toEqual(["from", "rev", "session"]);
    expect(toasts[0]).toContain("damaged");

    const newer = uuidv4();
    fs.writeFileSync(
      getSessionLogFilePath(newer),
      logLine({
        t: "header",
        format: "continuous-session",
        v: 99,
        sessionId: newer,
      }),
    );
    openSessionForChat(m, newer, toast);
    expect(toasts[1]).toContain("newer version");
  });

  it("is what core's handler calls", () => {
    const core = fs.readFileSync(
      path.join(import.meta.dirname, "..", "core.ts"),
      "utf8",
    );
    const at = core.indexOf('on("history/loadOpen"');
    expect(core.slice(at, at + 200)).toMatch(
      /openSessionForChat\(historyManager, msg\.data\.id,[\s\S]*showToast/,
    );
  });

  it("opens whole, with no revision, whenever stubs could be unsafe", async () => {
    const whole = (o: {
      from: number;
      rev: string | null;
      session: Session;
    }) => {
      expect(o.from).toBe(0);
      expect(o.rev).toBeNull();
      expect(hasUnloaded(o.session.history)).toBe(false);
    };
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const json = new HistoryManager();
    const legacy = session(longHistory());
    json.save(legacy);
    whole(json.loadOpen(legacy.sessionId));

    const m = logManager();
    const queued = session(longHistory());
    m.save(queued);
    whole(m.loadOpen(queued.sessionId));
    await m.flush();

    const loop = { ...session(longHistory()), loopRequested: true };
    m.save(loop);
    await m.flush();
    whole(m.loadOpen(loop.sessionId));

    const blobs = session(longHistory());
    blobs.history[3] = assistant(big("gone"));
    m.save(blobs);
    await m.flush();
    fs.rmSync(getSessionBlobFolderPath(blobs.sessionId), {
      recursive: true,
      force: true,
    });
    whole(logManager().loadOpen(blobs.sessionId));

    const bad = session(longHistory());
    m.save(bad);
    await m.flush();
    fs.appendFileSync(getSessionLogFilePath(bad.sessionId), "not json\n");
    whole(logManager().loadOpen(bad.sessionId));
  });

  it("after a divergence opens the original whole and gives no revision of the copy", async () => {
    const { m, s, o, copies, file } = await opened();
    fs.appendFileSync(file, logLine({ t: "item", i: 100, v: user("theirs") }));
    m.saveDelta({
      sessionId: s.sessionId,
      baseRev: o.rev!,
      length: 101,
      items: [{ index: 100, item: user("mine") }],
      meta: {},
    });
    await m.flush();
    expect(copies).toHaveLength(1);
    const again = m.loadOpen(s.sessionId);
    expect(again.rev).toBeNull();
    expect(again.from).toBe(0);
    expect(again.session.history[100].message.content).toBe("theirs");
  });
});

describe("saving stubs", () => {
  it("keeps the items on disk without reading them again", async () => {
    const history = longHistory();
    history[3] = assistant(big("early"));
    const { m, s, o, file } = await opened(history);
    const before = fs.statSync(file).size;
    // Were the prefix decoded, this would be missed
    const blobs = getSessionBlobFolderPath(s.sessionId);
    const moved = `${blobs}-moved`;
    fs.renameSync(blobs, moved);
    const result = m.save({
      ...o.session,
      history: [...o.session.history, user("next")],
    });
    fs.renameSync(moved, blobs);
    await m.flush();
    expect(result.rev).toBeTruthy();
    const added = fs.readFileSync(file, "utf8").slice(before);
    expect(added.trim().split("\n")).toHaveLength(1);
    expect(texts(onDisk(s.sessionId))).toEqual([...texts(history), "next"]);
  });

  it("refuses a stub that names nothing, and writes nothing", async () => {
    const { m, s, file } = await opened();
    const bytes = fs.readFileSync(file, "utf8");
    const bare: ChatHistoryItem = { ...assistant(""), historyUnloaded: true };
    expect(() => m.save({ ...s, history: [user("u0"), bare] })).toThrow(
      UNLOADED_NOT_SAVED,
    );
    expect(() => new HistoryManager().save(session([bare]))).toThrow(
      UNLOADED_NOT_SAVED,
    );
    await m.flush();
    expect(fs.readFileSync(file, "utf8")).toBe(bytes);
  });

  it("refuses when the item is gone, and leaves the file alone", async () => {
    const { s, o, file } = await opened();
    fs.writeFileSync(
      file,
      logLine({
        t: "header",
        format: "continuous-session",
        v: 1,
        sessionId: s.sessionId,
      }) +
        logLine({ t: "item", i: 0, v: user("u0") }) +
        logLine({ t: "item", i: 1, v: assistant("something else") }),
    );
    const bytes = fs.readFileSync(file, "utf8");
    const other = logManager();
    expect(() => other.save(o.session)).toThrow(UNLOADED_NOT_SAVED);
    await other.flush();
    expect(fs.readFileSync(file, "utf8")).toBe(bytes);
  });

  it("fills a stub that moved with its own item", async () => {
    const { m, s, o } = await opened();
    const shifted = [user("new"), ...o.session.history];
    m.save({ ...o.session, history: shifted });
    await m.flush();
    expect(texts(onDisk(s.sessionId))).toEqual(["new", ...texts(s.history)]);
  });

  it("fills a copy under another id from the session it came from", async () => {
    const { m, s, o } = await opened();
    const id = uuidv4();
    m.save({ ...o.session, sessionId: id });
    await m.flush();
    expect(texts(onDisk(id))).toEqual(texts(s.history));
    expect(fs.readFileSync(getSessionLogFilePath(id), "utf8")).not.toContain(
      "historyUnloaded",
    );
  });

  it("finds the items on disk in a process that did not hand out the stubs", async () => {
    const { s, o } = await opened();
    const other = logManager();
    other.save({ ...o.session, history: [...o.session.history, user("next")] });
    await other.flush();
    expect(texts(onDisk(s.sessionId))).toEqual([...texts(s.history), "next"]);
  });

  it("does not write over another window's turn", async () => {
    const { m, s, o, copies, file } = await opened();
    fs.appendFileSync(file, logLine({ t: "item", i: 100, v: user("theirs") }));
    m.save({ ...o.session, history: [...o.session.history, user("mine")] });
    await m.flush();
    expect(onDisk(s.sessionId)[100].message.content).toBe("theirs");
    expect(copies).toHaveLength(1);
    expect(texts(onDisk(copies[0]))).toEqual([...texts(s.history), "mine"]);

    // Later whole saves go on in the copy
    m.save({
      ...o.session,
      history: [...o.session.history, user("mine"), assistant("more")],
    });
    await m.flush();
    expect(copies).toHaveLength(1);
    expect(texts(onDisk(copies[0])).slice(100)).toEqual(["mine", "more"]);
  });

  it("keeps this window's own earlier items when another window rewrote them", async () => {
    const history = longHistory();
    history[3] = assistant(big("early"));
    const { m, s, o, copies, file } = await opened(history);
    // Another window rewrote an early item and replaced the whole file
    const theirs = [...history];
    theirs[1] = assistant("theirs");
    const other = logManager();
    other.load(s.sessionId);
    other.save({ ...s, history: theirs });
    await other.flush();
    const replay = replaySessionLog(fs.readFileSync(file, "utf8"));
    if ("reason" in replay) throw new Error(replay.reason);
    fs.rmSync(file);
    fs.writeFileSync(
      file,
      logLine({
        t: "header",
        format: "continuous-session",
        v: 1,
        sessionId: s.sessionId,
      }) +
        [...replay.meta]
          .map(([k, v]) => logLine({ t: "meta", k, v }))
          .join("") +
        replay.items.map((v, i) => logLine({ t: "item", i, v })).join(""),
    );
    // Something in this process reads the file again meanwhile
    m.load(s.sessionId);
    m.setRunFields(s.sessionId, { status: "done" });
    await m.flush();

    const range = m.loadRange(
      s.sessionId,
      0,
      4,
      handles(o.session.history.slice(0, 4)),
    );
    expect(range.items[1].message.content).toBe("a1");
    expect(range.items[3].message.content).toBe(history[3].message.content);

    m.save({ ...o.session, history: [...o.session.history, user("mine")] });
    await m.flush();
    const mine = copies.length ? onDisk(copies[0]) : onDisk(s.sessionId);
    expect(texts(mine)).toEqual([...texts(history), "mine"]);
  });

  it("makes a copy with the real items when the client is behind the file", async () => {
    const { m, s, o, copies, file } = await opened();
    fs.appendFileSync(file, logLine({ t: "item", i: 100, v: user("theirs") }));
    m.setRunFields(s.sessionId, { status: "done" });
    await m.flush();
    m.save({ ...o.session, history: [...o.session.history, user("mine")] });
    await m.flush();
    expect(copies).toHaveLength(1);
    expect(texts(onDisk(copies[0]))).toEqual([...texts(s.history), "mine"]);
    expect(onDisk(s.sessionId)[100].message.content).toBe("theirs");
  });

  it("answers a delta that carries a stub with a request for the whole session", async () => {
    const { m, s, o } = await opened();
    for (const index of [1, 100]) {
      const result = m.saveDelta({
        sessionId: s.sessionId,
        baseRev: o.rev!,
        length: 102,
        items: [
          { index, item: o.session.history[1] },
          ...(index === 1 ? [{ index: 100, item: user("x") }] : []),
          { index: 101, item: assistant("y") },
        ],
        meta: {},
      });
      expect(result).toEqual({ rev: null, needFull: true });
    }
    await m.flush();
    expect(onDisk(s.sessionId)).toHaveLength(100);
  });

  it("the log writer itself never writes a stub", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stubs-"));
    const writer = new SessionLogWriter({
      logFile: (id) => path.join(dir, `${id}.jsonl`),
      jsonFile: (id) => path.join(dir, `${id}.json`),
      blobDir: (id) => path.join(dir, id),
    });
    const stub: ChatHistoryItem = { ...assistant(""), historyUnloaded: true };
    const s = session([user("a"), assistant("b")]);
    expect(() => writer.saveFull({ ...s, history: [stub] })).toThrow();
    const { rev } = writer.saveFull(s);
    expect(
      writer.saveDelta({
        sessionId: s.sessionId,
        baseRev: rev!,
        length: 2,
        items: [{ index: 1, item: stub }],
        meta: {},
      }),
    ).toEqual({ rev: null, needFull: true });
    await writer.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("a stub an earlier build saved loads as a plain item and can be saved", async () => {
    const m = logManager();
    const s = session(longHistory());
    m.save(s);
    await m.flush();
    fs.appendFileSync(
      getSessionLogFilePath(s.sessionId),
      logLine({
        t: "item",
        i: 1,
        v: { ...assistant(""), historyUnloaded: true },
      }),
    );
    const again = logManager();
    const loaded = again.load(s.sessionId);
    expect(hasUnloaded(loaded.history)).toBe(false);
    again.save({ ...loaded, history: [...loaded.history, user("next")] });
    await again.flush();
    expect(onDisk(s.sessionId)).toHaveLength(101);
  });
});

describe("loadRange for stubs", () => {
  it("returns the items the stubs stand for", async () => {
    const { m, s, o } = await opened();
    const range = m.loadRange(
      s.sessionId,
      2,
      6,
      handles(o.session.history.slice(2, 6)),
    );
    expect(range.from).toBe(2);
    expect(range.items[1]).toEqual(s.history[3]);
    expect(range.items[3]).toEqual(s.history[5]);
    expect(range.items[0].historyUnloaded).toBe(true);
    expect(range.checkpoints).toEqual([{ index: 91 }]);
  });

  it("fails when an item cannot be found", async () => {
    const { s, o, file } = await opened();
    const expect_ = handles(o.session.history.slice(0, 4));
    fs.rmSync(file);
    expect(() => logManager().loadRange(s.sessionId, 0, 4, expect_)).toThrow(
      UNLOADED_NOT_READ,
    );
    expect(() => logManager().loadRange(s.sessionId, 0, 9, expect_)).toThrow(
      UNLOADED_NOT_READ,
    );
  });

  it("reads the copy after a divergence", async () => {
    const { m, s, o, copies, file } = await opened();
    fs.appendFileSync(
      file,
      logLine({ t: "item", i: 1, v: assistant("theirs") }),
    );
    m.saveDelta({
      sessionId: s.sessionId,
      baseRev: o.rev!,
      length: 101,
      items: [{ index: 100, item: user("mine") }],
      meta: {},
    });
    await m.flush();
    expect(copies).toHaveLength(1);
    expect(m.loadRange(s.sessionId, 1, 2).items[0].message.content).toBe("a1");
    // Also while the copy has writes queued
    m.save({
      ...o.session,
      history: [...o.session.history, user("mine"), assistant("more")],
    });
    const range = m.loadRange(s.sessionId, 100, 102);
    expect(texts(range.items)).toEqual(["mine", "more"]);
    await m.flush();
  });

  it("leaves a damaged .json for a load to report", () => {
    const id = uuidv4();
    fs.writeFileSync(getSessionFilePath(id), "{broken");
    expect(new HistoryManager().loadRange(id, 0, 1).items).toEqual([]);
    expect(new HistoryManager().loadWithStatus(id).damaged).toBeDefined();
  });
});

describe("what stays loaded before the summary", () => {
  const withRounds = (rounds: number) => {
    const history: ChatHistoryItem[] = [user("start")];
    for (let i = 0; i < rounds; i++) {
      history.push(
        ...toolRound(
          `c${i}`,
          `${i % 7 === 0 ? "Error: " : ""}${"x".repeat(500 + i)}`,
          {
            args: { filepath: `src/f${i % 11}.ts` },
            ...(i % 5 === 0 && { status: "errored" }),
          },
        ),
      );
    }
    return history;
  };

  it("numbers results and lists them after a later summary as the whole history does", () => {
    const history = withRounds(60);
    history[100] = { ...history[100], conversationSummary: "s" };
    history.push(user("next"), ...toolRound("late", "y".repeat(600)));
    const o = partialHistoryForOpen(history);
    expect(o.from).toBe(99);
    expect(resultIdsByCallId(o.history)).toEqual(resultIdsByCallId(history));
    const at = history.length - 1;
    const expected = checkpointIndex(history, at, CHECKPOINT_TOOL_NAMES);
    expect(expected).toContain("r");
    expect(checkpointIndex(o.history, at, CHECKPOINT_TOOL_NAMES)).toBe(
      expected,
    );
  });

  it("does the same when call ids repeat", () => {
    const history: ChatHistoryItem[] = [user("start")];
    for (let i = 0; i < 60; i++) {
      history.push(
        ...toolRound(`call_${i % 3}`, "z".repeat(450 + i * 10), {
          args: { filepath: `f${i}.ts` },
          ...(i === 20 && { status: "generated" }),
        }),
      );
    }
    history[100] = { ...history[100], conversationSummary: "s" };
    history.push(user("next"));
    const o = partialHistoryForOpen(history);
    expect(o.from).toBeGreaterThan(0);
    expect(resultIdsByCallId(o.history)).toEqual(resultIdsByCallId(history));
    expect(checkpointIndex(o.history, 110, CHECKPOINT_TOOL_NAMES)).toBe(
      checkpointIndex(history, 110, CHECKPOINT_TOOL_NAMES),
    );
  });

  it("keeps unfinished calls, earlier summaries, tool searches and marks of the last turn", () => {
    const history = longHistory(120, 111);
    history[11] = { ...assistant("old"), conversationSummary: "older" };
    history[21] = toolRound("w", "", { status: "calling" })[0];
    history[31] = toolRound("t", "found", { name: "search_tools" })[0];
    history[41] = {
      ...assistant("r"),
      reasoning: { text: "t", active: true, startAt: 1 },
    };
    const o = partialHistoryForOpen(history);
    for (const i of [11, 21, 31, 41]) expect(o.history[i]).toBe(history[i]);
    expect(o.history[13].historyUnloaded).toBe(true);

    const turn = withRounds(50);
    turn[10] = { ...turn[10], interrupted: "stopped" };
    turn[90] = { ...turn[90], conversationSummary: "s" };
    const t = partialHistoryForOpen(turn);
    expect(t.history[10].interrupted).toBe("stopped");
    // c5 failed: the repeat guard may read it
    expect(t.history[11].historyUnloaded).toBeUndefined();
    expect(t.history[3].historyUnloaded).toBe(true);
  });

  it("records the files a result names, and the newest calls for the reviewer", () => {
    const history: ChatHistoryItem[] = [user("start")];
    history.push(
      ...toolRound("a", "```ts src/one.ts\nlet a\n```", {
        uri: "file:///r/two.ts",
      }),
    );
    for (let i = 0; i < 50; i++) {
      history.push(
        ...toolRound(`c${i}`, i === 49 ? "[Security notice: x]\n\nhi" : "ok"),
      );
    }
    history.push(
      { ...user("mid"), conversationSummary: "s" },
      assistant("end"),
    );
    const o = partialHistoryForOpen(history);
    expect(o.history[1].unloadedHistory?.calls?.[0].files).toEqual([
      "src/one.ts",
      "file:///r/two.ts",
    ]);
    const reviewed = o.history
      .flatMap((item) => item.unloadedHistory?.calls ?? [])
      .filter((c) => c.review);
    expect(reviewed).toHaveLength(MAX_TOOL_CALLS);
    expect(REVIEWED_CALLS).toBe(MAX_TOOL_CALLS);
    expect(reviewed.at(-1)?.review).toEqual({
      args: { filepath: "src/c49.ts" },
      flagged: true,
    });
  });

  it("keeps background commands a later request may report", () => {
    const history = longHistory();
    const cmd = { name: "run_terminal_command", args: { command: "npm test" } };
    const [call, result] = toolRound(
      "bg",
      "Command is running in the background (id cmd-4).",
      cmd,
    );
    const [call2, result2] = toolRound("live", "ok", cmd);
    history.splice(3, 0, call, result, call2, result2);
    const o = partialHistoryForOpen(history, {
      liveCommands: new Set(["live"]),
    });
    expect(o.history.slice(3, 7)).toEqual([call, result, call2, result2]);
    expect(o.history[1].historyUnloaded).toBe(true);
  });

  it("opens whole a history it cannot read", () => {
    const history = longHistory();
    history[5] = { contextItems: [] } as unknown as ChatHistoryItem;
    expect(partialHistoryForOpen(history).from).toBe(0);
  });
});

describe("summaries a stale save keeps", () => {
  const strip = (s: Session): Session => ({
    ...s,
    history: s.history.map(
      ({
        conversationSummary: _s,
        conversationSummaryHistoryLength: _n,
        ...rest
      }) => rest,
    ),
  });
  const summarised = () =>
    session([
      user("q"),
      {
        ...assistant("a"),
        conversationSummary: "S",
        conversationSummaryHistoryLength: 2,
      },
      user("q2"),
    ]);

  it("keeps one that is still queued, and one on disk read by another process", async () => {
    const m = logManager();
    const s = summarised();
    m.save(s);
    m.save(strip(s));
    await m.flush();
    expect(onDisk(s.sessionId)[1]).toMatchObject({
      conversationSummary: "S",
      conversationSummaryHistoryLength: 2,
    });
    const other = logManager();
    other.save({ ...strip(s), history: [...strip(s).history, assistant("b")] });
    await other.flush();
    expect(onDisk(s.sessionId)[1].conversationSummary).toBe("S");
  });

  it("keeps a summary stored as a blob, on a delta too", async () => {
    const m = logManager();
    const s = summarised();
    const long = big("summary");
    s.history[1] = { ...s.history[1], conversationSummary: long };
    m.save(s);
    await m.flush();
    const other = logManager();
    other.load(s.sessionId);
    const { rev } = other.save(s);
    other.saveDelta({
      sessionId: s.sessionId,
      baseRev: rev!,
      length: 3,
      items: [{ index: 1, item: assistant("changed") }],
      meta: {},
    });
    await other.flush();
    expect(onDisk(s.sessionId)[1].conversationSummary).toBe(long);
  });

  it("does not bring one back to a shorter history, or after it was deleted", async () => {
    const m = logManager();
    const s = summarised();
    m.save(s);
    await m.flush();
    m.save({ ...s, history: strip(s).history.slice(0, 2) });
    await m.flush();
    expect(onDisk(s.sessionId)[1].conversationSummary).toBeUndefined();

    m.save(s);
    await m.flush();
    m.deleteConversationSummary(s.sessionId, 1);
    m.save(strip(s));
    await m.flush();
    expect(onDisk(s.sessionId)[1].conversationSummary).toBeUndefined();
  });

  it("sees a summary another window added, also while fields are queued", async () => {
    const m = logManager();
    const s = session([user("q"), assistant("a")]);
    m.save(s);
    await m.flush();
    fs.appendFileSync(
      getSessionLogFilePath(s.sessionId),
      logLine({
        t: "item",
        i: 1,
        v: { ...assistant("a"), conversationSummary: "T" },
      }),
    );
    m.setRunFields(s.sessionId, { status: "done" });
    const held = (m as any).keepDiskSummaries(s) as Session;
    expect(held.history[1].conversationSummary).toBe("T");
    await m.flush();
    // Taken in with the other window's turns
    expect(
      ((m as any).keepDiskSummaries(s) as Session).history[1]
        .conversationSummary,
    ).toBe("T");
  });

  it("sets a damaged file aside before a save writes over it", () => {
    const m = new HistoryManager();
    const s = session([user("q")]);
    fs.writeFileSync(getSessionFilePath(s.sessionId), "{broken");
    m.save(s);
    expect(
      fs
        .readdirSync(getSessionsFolderPath())
        .some((n) => n.startsWith(`${s.sessionId}.corrupt-`)),
    ).toBe(true);
    expect(texts(onDisk(s.sessionId))).toEqual(["q"]);
  });

  it("ignores a .json without a history", () => {
    const m = new HistoryManager();
    const s = session([user("q")]);
    fs.writeFileSync(getSessionFilePath(s.sessionId), '{"title":"x"}');
    m.save(s);
    expect(texts(onDisk(s.sessionId))).toEqual(["q"]);
  });
});

describe("search over history left on disk", () => {
  it("finds it and says where it is", async () => {
    const history = longHistory();
    history.splice(3, 0, ...toolRound("c", "tool output"));
    history[7] = assistant("the zanzibarquokka appears");
    const { s, o } = await opened(history);
    expect(o.session.history[7].historyUnloaded).toBe(true);
    const found = await searchSessions({
      query: "zanzibarquokka",
      timeBudgetMs: 60_000,
      maxSessions: 100_000,
    });
    expect(found.hits.find((h) => h.sessionId === s.sessionId)?.index).toBe(7);
  });

  it("finds text inside one chat's stubs and sends back only where it is", async () => {
    const history = longHistory(500, 491);
    history[7] = assistant("the Needle is here");
    history[301] = assistant(`${big("long")}a needle at the end`);
    history[303] = {
      message: {
        role: "assistant",
        content: [{ type: "text", text: "needle in parts" }],
      },
      contextItems: [],
    };
    const { m, s, o, file } = await opened(history);
    const expect_ = handles(o.session.history.slice(0, 490));
    const bytes = fs.readFileSync(file, "utf8");
    const find = (manager: HistoryManager, query: string, exact = false) =>
      readRangeForChat(manager, {
        id: s.sessionId,
        from: 0,
        to: 490,
        expect: expect_,
        find: { query, caseSensitive: exact },
      });
    // Held by this process, and read from disk by another
    for (const manager of [m, logManager()]) {
      const range = await find(manager, "needle");
      expect(range.items).toEqual([]);
      expect(range.found).toEqual({ query: "needle", matches: [7, 301, 303] });
      expect((await find(manager, "Needle", true)).found?.matches).toEqual([7]);
      expect((await find(manager, "absent")).found?.matches).toEqual([]);
    }
    const part = await m.findInRange(
      s.sessionId,
      300,
      302,
      expect_.slice(300, 302),
      {
        query: "needle",
      },
    );
    expect(part.found?.matches).toEqual([301]);
    expect(fs.readFileSync(file, "utf8")).toBe(bytes);
  });

  it("searches held stubs without reading their tool output", async () => {
    const history = longHistory();
    const round = toolRound("c", big("output"));
    round[0].message.content = "looking for the needle";
    history.splice(3, 0, ...round);
    const { m, s, o } = await opened(history);
    fs.rmSync(getSessionBlobFolderPath(s.sessionId), {
      recursive: true,
      force: true,
    });
    const range = await m.findInRange(
      s.sessionId,
      3,
      4,
      handles(o.session.history.slice(3, 4)),
      { query: "needle" },
    );
    expect(range.found?.matches).toEqual([3]);
  });

  it("refuses a search it cannot answer in full", async () => {
    const { m, s, o, file } = await opened();
    const expect_ = handles(o.session.history.slice(0, 4));
    const find = (manager: HistoryManager, query: unknown, to = 4) =>
      manager.findInRange(s.sessionId, 0, to, expect_, query);
    await expect(find(m, { query: "" })).rejects.toThrow(UNLOADED_NOT_READ);
    await expect(find(m, "a1")).rejects.toThrow(UNLOADED_NOT_READ);
    await expect(find(m, { query: "a1" }, 9)).rejects.toThrow(
      UNLOADED_NOT_READ,
    );
    fs.rmSync(file);
    await expect(find(logManager(), { query: "a1" })).rejects.toThrow(
      UNLOADED_NOT_READ,
    );
  });
});
