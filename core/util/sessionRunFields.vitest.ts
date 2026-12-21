/**
 * The run fields of a session (SessionRunFields: status, statusAt, parent,
 * agent, workspace; multi-session MS0b). Nothing writes them yet; what must
 * hold is that they are stored in the session file and sessions.json, read
 * back, kept by every save that leaves them out (a client never sends them),
 * by a rename, pin and archive, and by another window's save; and that a
 * fork or a copy does not take over the parent, status or workspace.
 */
import * as fs from "node:fs";

import { v4 as uuidv4 } from "uuid";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatHistoryItem, Session, SessionRunFields } from "../index.js";

import { forkSession } from "./forkSession.js";
import { HistoryManager } from "./history.js";
import { getSessionLogFilePath, getSessionsListPath } from "./paths.js";

function user(text: string): ChatHistoryItem {
  return { message: { role: "user", content: text }, contextItems: [] };
}

function assistant(text: string): ChatHistoryItem {
  return { message: { role: "assistant", content: text }, contextItems: [] };
}

function session(history: ChatHistoryItem[], extra: Partial<Session> = {}) {
  const s: Session = {
    sessionId: uuidv4(),
    title: "A title",
    workspaceDirectory: "/ws",
    history,
    ...extra,
  };
  return s;
}

const RUN: Required<SessionRunFields> = {
  status: "needs-you",
  statusAt: 1234,
  parent: { sessionId: "p-1", toolCallId: "call_1" },
  agent: "explore",
  workspace: { kind: "worktree", path: "/wt/a", branch: "continued/a" },
};

function listed(id: string) {
  const list = JSON.parse(fs.readFileSync(getSessionsListPath(), "utf8"));
  return list.find((s: { sessionId: string }) => s.sessionId === id);
}

function runOf(s: object): SessionRunFields {
  const r = s as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["status", "statusAt", "parent", "agent", "workspace"]) {
    if (r[k] !== undefined) out[k] = r[k];
  }
  return out as SessionRunFields;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ["json", false],
  ["log", true],
] as const)("run fields with %s storage", (_name, useLog) => {
  function manager(): HistoryManager {
    const m = new HistoryManager();
    m.setSessionLog(useLog);
    return m;
  }

  it("round-trips through the session file and sessions.json", async () => {
    const m = manager();
    const s = session([user("q"), assistant("a")], RUN);
    m.save(s);
    await m.flush();
    expect(runOf(new HistoryManager().load(s.sessionId))).toEqual(RUN);
    expect(runOf(listed(s.sessionId))).toEqual(RUN);
  });

  it("are kept by a whole save that leaves them out", async () => {
    const m = manager();
    const s = session([user("q"), assistant("a")]);
    m.save(s);
    m.setRunFields(s.sessionId, RUN);
    // The client's next save holds no run field
    m.save({ ...s, history: [...s.history, user("more")] });
    await m.flush();
    const back = new HistoryManager().load(s.sessionId);
    expect(back.history).toHaveLength(3);
    expect(runOf(back)).toEqual(RUN);
    expect(runOf(listed(s.sessionId))).toEqual(RUN);
  });

  it("are kept by a save from a process that loaded the session", async () => {
    const first = manager();
    const s = session([user("q"), assistant("a")], RUN);
    first.save(s);
    await first.flush();
    // Another process (the CLI, a window after a reload) loads and saves it
    const other = manager();
    const loaded = other.load(s.sessionId);
    const { status, statusAt, parent, agent, workspace, ...clientView } =
      loaded;
    other.save({ ...clientView, history: [...loaded.history, user("more")] });
    await other.flush();
    expect(runOf(new HistoryManager().load(s.sessionId))).toEqual(RUN);
  });

  it("setRunFields with undefined removes one and keeps the rest", async () => {
    const m = manager();
    const s = session([user("q"), assistant("a")], RUN);
    m.save(s);
    const entry = m.setRunFields(s.sessionId, {
      status: "done",
      workspace: undefined,
    });
    await m.flush();
    const { workspace, ...rest } = RUN;
    const expected = { ...rest, status: "done" };
    expect(runOf(entry)).toEqual(expected);
    expect(runOf(new HistoryManager().load(s.sessionId))).toEqual(expected);
    expect(runOf(listed(s.sessionId))).toEqual(expected);
  });

  it("survive a rename, a pin and an archive", async () => {
    const m = manager();
    const s = session([user("q"), assistant("a")], RUN);
    m.save(s);
    await m.flush();
    const other = manager();
    other.rename(s.sessionId, "Renamed");
    other.setPinned(s.sessionId, true);
    other.setArchived(s.sessionId, true);
    await other.flush();
    const back = new HistoryManager().load(s.sessionId);
    expect(back.title).toBe("Renamed");
    expect(runOf(back)).toEqual(RUN);
    expect(runOf(listed(s.sessionId))).toEqual(RUN);
    expect(listed(s.sessionId).archived).toBeTypeOf("number");
    expect(listed(s.sessionId).pinned).toBeTypeOf("number");
  });

  it("excludeChildren leaves out sessions with a parent", async () => {
    const m = manager();
    const child = session([user("c"), assistant("a")], RUN);
    const top = session([user("t"), assistant("a")]);
    m.save(child);
    m.save(top);
    await m.flush();
    const ids = (opts: { excludeChildren?: boolean }) =>
      m.list(opts).map((x) => x.sessionId);
    expect(ids({})).toEqual(
      expect.arrayContaining([child.sessionId, top.sessionId]),
    );
    expect(ids({ excludeChildren: true })).toContain(top.sessionId);
    expect(ids({ excludeChildren: true })).not.toContain(child.sessionId);
  });
});

describe("run fields in the session log, with other windows", () => {
  function logManager(): HistoryManager {
    const m = new HistoryManager();
    m.setSessionLog(true);
    return m;
  }

  it("a status another window set is not reverted by this window's save", async () => {
    const m = logManager();
    const s = session([user("q"), assistant("a")], { status: "working" });
    m.save(s);
    await m.flush(s.sessionId);
    // Another window sets the status: one field line
    fs.appendFileSync(
      getSessionLogFilePath(s.sessionId),
      `${JSON.stringify({ t: "meta", k: "status", v: "done" })}\n`,
    );
    // This window still holds "working" (it never changed it) and saves
    m.save({ ...s, status: "working", title: "Still here" });
    await m.flush(s.sessionId);
    const back = new HistoryManager().load(s.sessionId);
    expect(back.status).toBe("done");
    expect(back.title).toBe("Still here");
  });

  it("a delta save leaves the run fields as they are", async () => {
    const m = logManager();
    const s = session([user("q")], RUN);
    const { rev } = m.save(s);
    m.saveDelta({
      sessionId: s.sessionId,
      baseRev: rev!,
      length: 2,
      items: [{ index: 1, item: assistant("a") }],
      meta: { title: s.title, workspaceDirectory: s.workspaceDirectory },
    });
    await m.flush(s.sessionId);
    const back = new HistoryManager().load(s.sessionId);
    expect(back.history).toHaveLength(2);
    expect(runOf(back)).toEqual(RUN);
  });

  it("the copy made when windows diverge keeps the agent and nothing else of them", async () => {
    const m = logManager();
    const diverged: string[] = [];
    m.onSessionDiverged((e) => diverged.push(e.copyId));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = session([user("q")], RUN);
    const { rev } = m.save(s);
    await m.flush(s.sessionId);
    fs.appendFileSync(
      getSessionLogFilePath(s.sessionId),
      `${JSON.stringify({ t: "item", i: 1, v: assistant("other window") })}\n`,
    );
    m.saveDelta({
      sessionId: s.sessionId,
      baseRev: rev!,
      length: 2,
      items: [{ index: 1, item: assistant("mine") }],
      meta: {},
    });
    await m.flush(s.sessionId);
    expect(diverged).toHaveLength(1);
    expect(runOf(new HistoryManager().load(s.sessionId))).toEqual(RUN);
    expect(runOf(new HistoryManager().load(diverged[0]))).toEqual({
      agent: RUN.agent,
    });
  });

  it("the copy made from a whole save behind the file keeps only the agent", async () => {
    const m = logManager();
    const diverged: string[] = [];
    m.onSessionDiverged((e) => diverged.push(e.copyId));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = session([user("q")]);
    m.save(s);
    await m.flush(s.sessionId);
    // Another window adds a turn; this process's next write (fields only)
    // takes the file as it is, and checks the client's next whole save
    fs.appendFileSync(
      getSessionLogFilePath(s.sessionId),
      `${JSON.stringify({ t: "item", i: 1, v: assistant("other window") })}\n`,
    );
    m.setRunFields(s.sessionId, RUN);
    await m.flush(s.sessionId);
    // This window's client still has only its own turn, plus one more
    m.save({ ...s, history: [user("q"), assistant("mine")] });
    await m.flush();
    expect(diverged).toHaveLength(1);
    expect(runOf(new HistoryManager().load(s.sessionId))).toEqual(RUN);
    expect(runOf(new HistoryManager().load(diverged[0]))).toEqual({
      agent: RUN.agent,
    });
  });
});

describe("forkSession and the run fields", () => {
  it("keeps the agent, and not the parent, status or workspace", () => {
    const parent = session([user("q"), assistant("a")], RUN);
    const fork = forkSession(parent, { sessionId: "fork-1" });
    expect(runOf(fork)).toEqual({ agent: RUN.agent });
  });
});
