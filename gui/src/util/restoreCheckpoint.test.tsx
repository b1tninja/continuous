import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { FileCheckpoint, Session } from "core";
import type { PropsWithChildren, ReactElement } from "react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdeMessengerProvider } from "../context/IdeMessenger";
import { MockIdeMessenger } from "../context/MockIdeMessenger";
import { switchSession } from "../redux/sessions/runtimesSlice";
import { newSession, setActive } from "../redux/slices/sessionSlice";
import { setupStore } from "../redux/store";
import { getChatDebugEvents, resetChatDebugForTests } from "./chatDebugLog";
import { forgetCheckpointNotices, snapshotForEditor } from "./editorCheckpoint";
import { useRestoreCheckpoint } from "./restoreCheckpoint";

/* ROADMAP UR11: why a file has no checkpoint, in the log and the preview. */

const WS = "file:///Users/user/workspace1";
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  forgetCheckpointNotices();
  resetChatDebugForTests();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

function messengerWith(readError?: string) {
  const messenger = new MockIdeMessenger();
  messenger.responses.getWorkspaceDirs = [WS];
  messenger.responses.getFileStats = {};
  messenger.responses.readFile = "now";
  messenger.responseHandlers["checkpoints/judgeFile"] = async ({ uri }) => ({
    secret: uri.endsWith(".env"),
  });
  if (readError) {
    messenger.responseHandlers.readFile = async () => {
      throw new Error(readError);
    };
  }
  return messenger;
}

function savedSession(files: FileCheckpoint[], sessionId = "s1"): Session {
  return JSON.parse(
    JSON.stringify({
      sessionId,
      title: "t",
      workspaceDirectory: WS,
      history: [
        {
          message: { id: "t1", role: "user", content: "go" },
          contextItems: [],
        },
      ],
      checkpoints: [{ turnId: "t1", createdAt: 1, files }],
    }),
  ) as Session;
}

/** Opens the preview of a session loaded with these saved snapshots. */
async function preview(files: FileCheckpoint[], messenger = messengerWith()) {
  const store = setupStore({ ideMessenger: messenger });
  store.dispatch(newSession(savedSession(files)));
  const wrapper = ({ children }: PropsWithChildren) => (
    <Provider store={store}>
      <IdeMessengerProvider messenger={messenger}>
        {children}
      </IdeMessengerProvider>
    </Provider>
  );
  const { result } = renderHook(() => useRestoreCheckpoint(), { wrapper });
  await act(() => result.current("t1"));
  const dialog = store.getState().ui.dialogMessage as ReactElement<{
    text: string;
    title: string;
  }>;
  render(dialog, { wrapper });
  const shown = () =>
    store.getState().ui.showDialog
      ? (store.getState().ui.dialogMessage as typeof dialog).props
      : undefined;
  const confirm = () => fireEvent.click(screen.getByText("Restore"));
  return { ...dialog.props, store, shown, confirm };
}

/** A messenger over files in memory; `locked` and `readOnly` name files. */
function disk(initial: Record<string, string>) {
  const messenger = messengerWith();
  const files = new Map(
    Object.entries(initial).map(([n, c]) => [`${WS}/${n}`, c]),
  );
  const d = {
    messenger,
    files,
    locked: new Set<string>(),
    readOnly: new Set<string>(),
    onWrite: () => {},
  };
  messenger.responseHandlers.fileExists = async ({ filepath }) =>
    files.has(filepath);
  messenger.responseHandlers.readFile = async ({ filepath }) => {
    if (d.locked.has(filepath)) throw new Error("EBUSY: locked");
    return files.get(filepath)!;
  };
  messenger.responseHandlers.writeFile = async ({ path, contents }) => {
    d.onWrite();
    if (d.readOnly.has(path)) throw new Error("EACCES: read-only");
    files.set(path, contents);
  };
  return d;
}

const kept = (name: string): FileCheckpoint => ({
  uri: `${WS}/${name}`,
  existed: true,
  content: "before",
});
const A = `${WS}/a.ts`;
const B = `${WS}/b.ts`;
const keptUris = (cps: { files: FileCheckpoint[] }[] | undefined) =>
  (cps ?? []).flatMap((c) => c.files.map((f) => f.uri));

const unread = (name: string, skipReason?: string): FileCheckpoint => ({
  uri: `${WS}/${name}`,
  existed: true,
  skipped: "unreadable",
  ...(skipReason ? { skipReason } : {}),
});

describe("a snapshot whose read throws", () => {
  it("is logged once per session and explained in the preview", async () => {
    const messenger = messengerWith("EACCES: permission denied");
    const post = vi.spyOn(messenger, "post");
    const a = await snapshotForEditor(messenger, `${WS}/a.ts`, "s1");
    await snapshotForEditor(messenger, `${WS}/a.ts`, "s1");
    await snapshotForEditor(messenger, `${WS}/b.ts`, "s1");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("EACCES: permission denied");
    expect(getChatDebugEvents()).toHaveLength(1);
    // The notice there already was, once per file, and no other
    expect(post.mock.calls.map((c) => c[0])).toEqual([
      "showToast",
      "showToast",
    ]);

    await snapshotForEditor(messenger, `${WS}/a.ts`, "s2");
    expect(warn).toHaveBeenCalledTimes(2);

    const { text, title } = await preview([
      a,
      { uri: `${WS}/c.ts`, existed: true, content: "before" },
    ]);
    expect(title).toBe("Restore to here?");
    expect(text).toContain(
      "Cannot restore, left as is: a.ts\nWhy: it could not be read (EACCES: permission denied).",
    );
    expect(text).toContain("Restore: c.ts");
    expect(screen.getByText("Restore")).toBeTruthy();
  });

  it("a secret skip is not logged as a failure", async () => {
    const messenger = messengerWith("never read");
    const file = await snapshotForEditor(messenger, `${WS}/.env`, "s1");
    expect(file).toEqual({
      uri: `${WS}/.env`,
      existed: true,
      skipped: "secret",
    });
    expect(warn).not.toHaveBeenCalled();
    expect(getChatDebugEvents()).toHaveLength(0);
  });
});

describe("a session none of whose files can be restored", () => {
  it("says so when every snapshot is unreadable", async () => {
    const { text, title, store } = await preview([
      unread("a.ts", "boom"),
      unread("b.ts", "bang"),
    ]);
    expect(title).toBe("Cannot restore files");
    expect(text).toMatch(
      /^None of the 2 files changed since this turn can be restored: no checkpoint of any of them could be taken\./,
    );
    expect(text).toContain("(boom)");
    expect(text).toContain("(bang)");
    expect(screen.queryByText("Restore")).toBeNull();
    expect(store.getState().session.checkpoints).toHaveLength(1);
  });

  it("loads older checkpoints that kept no reason", async () => {
    const { text } = await preview([unread("a.ts")]);
    expect(text).toContain(
      "The file changed since this turn cannot be restored",
    );
    expect(text).toContain("before the reason was recorded");
    expect(text).toContain("cannot be recovered");
  });

  it("gives each skipped file its own reason", async () => {
    const { text } = await preview([
      { uri: `${WS}/.env`, existed: true, skipped: "secret" },
      { uri: `${WS}/big.ts`, existed: true, skipped: "too_large" },
    ]);
    expect(text).toContain("no copy of any of them is kept");
    expect(text).toContain("can hold credentials");
    expect(text).toContain("90000 bytes");
    expect(text).toContain("use version control such as Git");
  });
});

describe("a file that fails at restore time", () => {
  it("is named in the preview, left alone, and its copy is kept", async () => {
    const d = disk({ "a.ts": "now", "b.ts": "now" });
    d.locked.add(A);
    const { text, store, confirm } = await preview(
      [kept("a.ts"), kept("b.ts")],
      d.messenger,
    );
    expect(text).toContain(
      "Cannot restore, left as is: a.ts\nWhy: it cannot be read now (EBUSY: locked). Its copy is kept, so you can try again.",
    );
    expect(text).not.toContain("version control");
    confirm();
    await waitFor(() =>
      expect(keptUris(store.getState().session.checkpoints)).toEqual([A]),
    );
    expect(d.files.get(A)).toBe("now");
    expect(d.files.get(B)).toBe("before");
  });

  it("does not claim the copy is missing when it is the only file", async () => {
    const d = disk({ "a.ts": "now" });
    d.locked.add(A);
    const { text, title } = await preview([kept("a.ts")], d.messenger);
    expect(title).toBe("Cannot restore files");
    expect(text).toMatch(
      /^The file changed since this turn cannot be restored right now\./,
    );
  });

  it.each([
    [[A], "Some files were not restored", "1 file was restored."],
    [[A, B], "No files were restored", "These files could not be put back:"],
  ])("reports failed writes (%#)", async (readOnly, title, lead) => {
    const d = disk({ "a.ts": "now", "b.ts": "now" });
    d.readOnly = new Set(readOnly);
    const { store, shown, confirm } = await preview(
      [kept("a.ts"), kept("b.ts")],
      d.messenger,
    );
    confirm();
    await waitFor(() => expect(shown()?.title).toBe(title));
    expect(shown()!.text).toContain(lead);
    expect(shown()!.text).toContain("a.ts: EACCES: read-only");
    expect(shown()!.text).toContain("restore again");
    expect(keptUris(store.getState().session.checkpoints)).toEqual(readOnly);
  });

  it("says so when a reply started while the list was open", async () => {
    const d = disk({ "a.ts": "now" });
    const { store, shown, confirm } = await preview(
      [kept("a.ts")],
      d.messenger,
    );
    act(() => {
      store.dispatch(setActive());
    });
    confirm();
    await waitFor(() =>
      expect(shown()?.text).toContain("A reply is still streaming"),
    );
    expect(d.files.get(A)).toBe("now");
  });
});

describe("a restore and the chat it belongs to", () => {
  it("restores nothing when another chat was opened before confirming", async () => {
    const d = disk({ "a.ts": "now" });
    const { store, shown, confirm } = await preview(
      [kept("a.ts")],
      d.messenger,
    );
    act(() => {
      store.dispatch(
        switchSession({ load: savedSession([kept("a.ts")], "s2") }),
      );
    });
    confirm();
    await waitFor(() => expect(shown()?.text).toContain("Another chat"));
    expect(d.files.get(A)).toBe("now");
  });

  it("prunes its own chat's checkpoints when another opens meanwhile", async () => {
    const d = disk({ "a.ts": "now" });
    const { store, confirm } = await preview([kept("a.ts")], d.messenger);
    d.onWrite = () =>
      store.dispatch(
        switchSession({ load: savedSession([kept("b.ts")], "s2") }),
      );
    confirm();
    await waitFor(() =>
      expect(store.getState().runtimes.parked.s1?.checkpoints).toEqual([]),
    );
    expect(keptUris(store.getState().session.checkpoints)).toEqual([B]);
  });
});
