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
  saveCurrentSession,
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
