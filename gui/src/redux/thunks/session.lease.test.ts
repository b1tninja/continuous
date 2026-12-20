import { Session } from "core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { newSession, setAllSessionMetadata } from "../slices/sessionSlice";
import { archiveSessions } from "../slices/uiSlice";
import { setupStore } from "../store";
import {
  archiveSession,
  loadSession,
  migrateArchivedSessions,
  resetArchivedSessionsMigration,
  restoreWorkspaceSession,
  saveCurrentSession,
  updateSession,
} from "./session";

const WORKSPACE = "file:///Users/user/workspace1";

function savedSession(sessionId: string): Session {
  return {
    sessionId,
    title: "Saved",
    workspaceDirectory: WORKSPACE,
    history: [
      {
        message: { id: `${sessionId}-m1`, role: "user", content: "hi" },
        contextItems: [],
      },
    ],
  } as unknown as Session;
}

function meta(sessionId: string) {
  return {
    sessionId,
    title: sessionId,
    dateCreated: "0",
    workspaceDirectory: WORKSPACE,
  };
}

/** A store that records what it asks core, in order. */
function setup() {
  const messenger = new MockIdeMessenger();
  messenger.responses["getWorkspaceDirs"] = [WORKSPACE];
  const calls: { type: string; data: any }[] = [];
  const request = messenger.request.bind(messenger);
  messenger.request = (async (type: any, data: any) => {
    calls.push({ type, data });
    return request(type, data);
  }) as typeof messenger.request;
  messenger.responseHandlers["history/load"] = async ({ id }) =>
    savedSession(id);
  const store = setupStore({ ideMessenger: messenger });
  return { store, messenger, calls };
}

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  window.workspacePaths = [WORKSPACE];
  resetArchivedSessionsMigration();
});
afterEach(() => {
  delete window.workspacePaths;
});

describe("leaving a session closes it in core", () => {
  it("loading another session closes the one left, after its save", async () => {
    const { store, calls } = setup();
    store.dispatch(newSession(savedSession("left")));
    await store.dispatch(
      loadSession({ sessionId: "next", saveCurrentSession: true }),
    );
    await settle();
    const types = calls.map((c) => `${c.type}:${c.data?.id ?? ""}`);
    const close = types.indexOf("history/close:left");
    expect(close).toBeGreaterThan(-1);
    const lastSave = Math.max(
      types.lastIndexOf("history/save:"),
      types.lastIndexOf("history/saveDelta:"),
    );
    expect(lastSave).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(lastSave);
    expect(types).not.toContain("history/close:next");
  });

  it("a new session closes the one left", async () => {
    const { store, calls } = setup();
    store.dispatch(newSession(savedSession("left")));
    await store.dispatch(
      saveCurrentSession({ openNewSession: true, generateTitle: false }),
    );
    await settle();
    expect(calls).toContainEqual({
      type: "history/close",
      data: { id: "left" },
    });
  });

  it("reopening the same session does not close it", async () => {
    const { store, calls } = setup();
    store.dispatch(newSession(savedSession("same")));
    await store.dispatch(
      loadSession({ sessionId: "same", saveCurrentSession: false }),
    );
    await settle();
    expect(calls.map((c) => c.type)).not.toContain("history/close");
  });
});

describe("every way of leaving a session closes it in core", () => {
  const types = (calls: { type: string; data: any }[]) =>
    calls.map((c) => `${c.type}:${c.data?.id ?? ""}`);

  it("a bare newSession (error page, fork, edit, tab bar) closes the one left", async () => {
    const { store, calls } = setup();
    store.dispatch(newSession(savedSession("left")));
    store.dispatch(newSession());
    await settle();
    expect(types(calls)).toContain("history/close:left");
  });

  it("waits for a save still in flight before it closes", async () => {
    const { store, messenger, calls } = setup();
    store.dispatch(newSession(savedSession("left")));
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    messenger.responseHandlers["history/save"] = async () => {
      await gate;
      return { rev: "1" } as any;
    };
    const saving = store.dispatch(updateSession(savedSession("left")));
    await settle();
    store.dispatch(newSession());
    await settle();
    expect(types(calls)).not.toContain("history/close:left");
    release();
    await saving;
    await settle();
    const t = types(calls);
    expect(t).toContain("history/close:left");
    expect(t.indexOf("history/close:left")).toBeGreaterThan(
      Math.max(
        t.lastIndexOf("history/save:"),
        t.lastIndexOf("history/saveDelta:"),
      ),
    );
  });

  it("does not close a session that is shown again before the close", async () => {
    const { store, calls } = setup();
    store.dispatch(newSession(savedSession("a")));
    store.dispatch(newSession(savedSession("b")));
    store.dispatch(newSession(savedSession("a")));
    await settle();
    expect(types(calls)).not.toContain("history/close:a");
    expect(types(calls)).toContain("history/close:b");
  });

  it("does not close a session that was never shown with messages", async () => {
    const { store, calls } = setup();
    store.dispatch(newSession());
    store.dispatch(newSession());
    await settle();
    expect(calls.map((c) => c.type)).not.toContain("history/close");
  });
});

describe("a shown session is opened in core", () => {
  const opens = (calls: { type: string; data: any }[]) =>
    calls.filter((c) => c.type === "history/open").map((c) => c.data.id);

  it("opens a loaded session, once", async () => {
    const { store, calls } = setup();
    await store.dispatch(
      loadSession({ sessionId: "next", saveCurrentSession: false }),
    );
    await settle();
    expect(opens(calls)).toEqual(["next"]);
  });

  it("opens a new session only once it has a message, so no empty session is opened", async () => {
    const { store, calls } = setup();
    const empty = store.getState().session.id;
    store.dispatch(newSession());
    await settle();
    expect(opens(calls)).toEqual([]);
    store.dispatch(newSession(savedSession("with-message")));
    await settle();
    expect(opens(calls)).toEqual(["with-message"]);
    expect(empty).not.toBe("with-message");
  });

  it("opens the session start-up restores", async () => {
    const { store, calls } = setup();
    const id = store.getState().session.id;
    await store.dispatch(restoreWorkspaceSession({ preferredId: id }));
    await settle();
    expect(opens(calls)).toEqual([id]);
  });

  it("opens a session again after it was left and shown again", async () => {
    const { store, calls } = setup();
    store.dispatch(newSession(savedSession("a")));
    store.dispatch(newSession(savedSession("b")));
    await settle();
    store.dispatch(newSession(savedSession("a")));
    await settle();
    expect(opens(calls)).toEqual(["a", "b", "a"]);
  });
});

describe("archive in core", () => {
  it("archives and restores through history/archive", async () => {
    const { store, calls } = setup();
    store.dispatch(setAllSessionMetadata([meta("a")]));
    await store.dispatch(archiveSession({ sessionId: "a", archived: true }));
    expect(calls).toContainEqual({
      type: "history/archive",
      data: { id: "a", archived: true },
    });
    expect(store.getState().session.allSessionMetadata[0].archived).toBeTypeOf(
      "number",
    );
    await store.dispatch(archiveSession({ sessionId: "a", archived: false }));
    expect(
      store.getState().session.allSessionMetadata[0].archived,
    ).toBeUndefined();
  });

  it("a refused archive puts the list back as it was and throws", async () => {
    const { store, messenger } = setup();
    store.dispatch(setAllSessionMetadata([meta("a")]));
    messenger.responseHandlers["history/list"] = async () => [meta("a")];
    messenger.responseHandlers["history/archive"] = async () => {
      throw new Error("Session a is not in the list");
    };
    await expect(
      store
        .dispatch(archiveSession({ sessionId: "a", archived: true }))
        .unwrap(),
    ).rejects.toMatchObject({ message: "Session a is not in the list" });
    expect(
      store.getState().session.allSessionMetadata[0].archived,
    ).toBeUndefined();
  });

  it("a refused restore keeps the session archived, in core's list and the webview's own", async () => {
    const { store, messenger } = setup();
    store.dispatch(
      setAllSessionMetadata([{ ...meta("a"), archived: 5 } as any]),
    );
    store.dispatch(archiveSessions({ sessionIds: ["a"], at: 5 }));
    messenger.responseHandlers["history/list"] = async () => [
      { ...meta("a"), archived: 5 },
    ];
    messenger.responseHandlers["history/archive"] = async () => {
      throw new Error("refused");
    };
    await expect(
      store
        .dispatch(archiveSession({ sessionId: "a", archived: false }))
        .unwrap(),
    ).rejects.toBeTruthy();
    expect(store.getState().session.allSessionMetadata[0].archived).toBe(5);
    expect(store.getState().ui.archivedSessions).toEqual({ a: 5 });
  });

  it("moves the webview's own archive list to core once, keeping each time", async () => {
    const { store, messenger, calls } = setup();
    store.dispatch(archiveSessions({ sessionIds: ["a"], at: 111 }));
    store.dispatch(archiveSessions({ sessionIds: ["gone"], at: 222 }));
    // Core no longer lists "gone": it refuses that one
    const answer = messenger.responseHandlers["history/archive"]!;
    messenger.responseHandlers["history/archive"] = async (data) => {
      if (data.id === "gone")
        throw new Error("Session gone is not in the list");
      return answer(data);
    };
    const result = await store.dispatch(migrateArchivedSessions()).unwrap();
    expect(result).toEqual({ moved: ["a"], kept: ["gone"] });
    expect(calls.filter((c) => c.type === "history/archive")).toEqual([
      { type: "history/archive", data: { id: "a", archived: true, at: 111 } },
      {
        type: "history/archive",
        data: { id: "gone", archived: true, at: 222 },
      },
    ]);
    // The refused one stays where it was, shown as archived as before
    expect(store.getState().ui.archivedSessions).toEqual({ gone: 222 });

    // Once per start: a second call asks nothing
    const asked = calls.length;
    await store.dispatch(migrateArchivedSessions());
    expect(calls.length).toBe(asked);
  });
});
