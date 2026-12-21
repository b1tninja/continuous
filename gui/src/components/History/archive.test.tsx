import { act, fireEvent, screen, within } from "@testing-library/react";
import type { BaseSessionMetadata } from "core";
import { describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import {
  MAX_ARCHIVED_SESSIONS,
  archiveSessions,
  restoreSessions,
  uiSlice,
} from "../../redux/slices/uiSlice";
import { renderWithProviders } from "../../util/test/render";
import { History } from "./index";
import { splitArchivedSessions } from "./util";

const session = (id: string, title = id): BaseSessionMetadata => ({
  sessionId: id,
  title,
  dateCreated: new Date().toString(),
  workspaceDirectory: "/tmp",
});

describe("archivedSessions (uiSlice)", () => {
  const reduce = uiSlice.reducer;
  const initial = reduce(undefined, { type: "init" });

  it("archives and restores by session id", () => {
    let state = reduce(
      initial,
      archiveSessions({ sessionIds: ["a", "b"], at: 5 }),
    );
    expect(state.archivedSessions).toEqual({ a: 5, b: 5 });
    state = reduce(state, restoreSessions({ sessionIds: ["a"] }));
    expect(state.archivedSessions).toEqual({ b: 5 });
  });

  it("works on state persisted before sessions could be archived", () => {
    const old = { ...initial, archivedSessions: undefined } as any;
    expect(
      reduce(old, archiveSessions({ sessionIds: ["a"], at: 1 }))
        .archivedSessions,
    ).toEqual({ a: 1 });
    expect(
      reduce(old, restoreSessions({ sessionIds: ["a"] })).archivedSessions,
    ).toBeUndefined();
  });

  it("forgets the oldest once it holds more than the cap", () => {
    let state = initial;
    for (let i = 0; i < MAX_ARCHIVED_SESSIONS + 2; i++) {
      state = reduce(state, archiveSessions({ sessionIds: [`s${i}`], at: i }));
    }
    const ids = Object.keys(state.archivedSessions);
    expect(ids).toHaveLength(MAX_ARCHIVED_SESSIONS);
    expect(ids).not.toContain("s0");
    expect(ids).toContain("s2");
  });
});

describe("splitArchivedSessions", () => {
  it("moves sessions core marks archived apart", () => {
    const all = [session("a"), { ...session("b"), archived: 7 }, session("c")];
    const { active, archived } = splitArchivedSessions(all);
    expect(active.map((s) => s.sessionId)).toEqual(["a", "c"]);
    expect(archived.map((s) => s.sessionId)).toEqual(["b"]);
  });

  it("keeps the order and moves archived sessions apart", () => {
    const all = ["a", "b", "c"].map((id) => session(id));
    const { active, archived } = splitArchivedSessions(all, { b: 1 });
    expect(active.map((s) => s.sessionId)).toEqual(["a", "c"]);
    expect(archived.map((s) => s.sessionId)).toEqual(["b"]);
    expect(splitArchivedSessions(all, undefined).archived).toEqual([]);
  });
});

function archivedAt(
  store: {
    getState: () => { session: { allSessionMetadata: BaseSessionMetadata[] } };
  },
  id: string,
): number | undefined {
  return store
    .getState()
    .session.allSessionMetadata.find((s) => s.sessionId === id)?.archived;
}

describe("History with archived sessions", () => {
  async function renderHistory(
    refuse?: (data: { archived: boolean }) => boolean,
  ) {
    const mockIdeMessenger = new MockIdeMessenger();
    if (refuse) {
      // Core's list, which a refused change is reconciled against
      const archivedInCore: Record<string, number> = {};
      mockIdeMessenger.responseHandlers["history/list"] = async () => [
        session("one", "First chat"),
        {
          ...session("two", "Second chat"),
          ...(archivedInCore.two && { archived: archivedInCore.two }),
        },
      ];
      const answer = mockIdeMessenger.responseHandlers["history/archive"]!;
      mockIdeMessenger.responseHandlers["history/archive"] = async (data) => {
        if (refuse(data))
          throw new Error(`Session ${data.id} is not in the list`);
        if (data.archived) archivedInCore[data.id] = 7;
        else delete archivedInCore[data.id];
        return answer(data);
      };
    }
    const rendered = await renderWithProviders(<History />, {
      mockIdeMessenger,
    });
    const { setAllSessionMetadata } =
      await import("../../redux/slices/sessionSlice");
    act(() => {
      rendered.store.dispatch(
        setAllSessionMetadata([
          session("one", "First chat"),
          session("two", "Second chat"),
        ]),
      );
    });
    return rendered;
  }

  it("moves an archived session to a collapsed Archived group, and Restore brings it back", async () => {
    const { store } = await renderHistory();
    expect(screen.queryByTestId("history-archived")).toBe(null);

    const row = screen.getByText("Second chat").closest("tr")!;
    fireEvent.mouseEnter(row);
    fireEvent.click(within(row).getByTestId("history-row-archive-1"));
    await act(async () => {});
    // Core keeps the flag (history/archive); the webview's own list is unused
    expect(archivedAt(store, "two")).toEqual(expect.any(Number));
    expect(store.getState().ui.archivedSessions).toEqual({});

    // Out of the date groups, into a group that starts closed
    const toggle = screen.getByTestId("history-archived-toggle");
    expect(toggle.textContent).toBe("Archived (1)");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Second chat")).toBe(null);
    expect(screen.getByText("First chat")).toBeTruthy();

    fireEvent.click(toggle);
    const archivedRow = screen.getByText("Second chat").closest("tr")!;
    fireEvent.mouseEnter(archivedRow);
    fireEvent.click(within(archivedRow).getByTestId("history-row-restore-1"));
    await act(async () => {});
    expect(archivedAt(store, "two")).toBeUndefined();
    expect(screen.queryByTestId("history-archived")).toBe(null);
    expect(screen.getByText("Second chat")).toBeTruthy();
  });

  it("a refused Archive leaves the row and says why and what to do", async () => {
    const { store } = await renderHistory(() => true);
    const row = screen.getByText("Second chat").closest("tr")!;
    fireEvent.mouseEnter(row);
    fireEvent.click(within(row).getByTestId("history-row-archive-1"));
    await act(async () => {});
    await act(async () => {});
    expect(archivedAt(store, "two")).toBeUndefined();
    expect(screen.queryByTestId("history-archived")).toBe(null);
    expect(screen.getByText("Second chat")).toBeTruthy();
    const notice = screen.getByTestId("history-undo");
    expect(notice.textContent).toContain("“Second chat” could not be archived");
    expect(notice.textContent).toContain("is not in the list");
    expect(notice.textContent).toContain("try Archive again");
  });

  it("a refused Restore keeps the session archived and says why", async () => {
    const { store } = await renderHistory((d) => !d.archived);
    const row = screen.getByText("Second chat").closest("tr")!;
    fireEvent.mouseEnter(row);
    fireEvent.click(within(row).getByTestId("history-row-archive-1"));
    await act(async () => {});
    fireEvent.click(screen.getByTestId("history-archived-toggle"));
    const archivedRow = screen.getByText("Second chat").closest("tr")!;
    fireEvent.mouseEnter(archivedRow);
    fireEvent.click(within(archivedRow).getByTestId("history-row-restore-1"));
    await act(async () => {});
    await act(async () => {});
    expect(archivedAt(store, "two")).toEqual(expect.any(Number));
    expect(screen.getByTestId("history-archived-toggle").textContent).toBe(
      "Archived (1)",
    );
    const notice = screen.getByTestId("history-undo");
    expect(notice.textContent).toContain("“Second chat” could not be restored");
    expect(notice.textContent).toContain("try Restore again");
  });
});
