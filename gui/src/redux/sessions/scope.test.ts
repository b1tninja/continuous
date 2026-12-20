import { afterEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { registerLoopWorker } from "../../util/subagents/loopWorkers";
import {
  setActive,
  setInactive,
  setAllSessionMetadata,
  updateSessionTitle,
} from "../slices/sessionSlice";
import { setupStore } from "../store";
import {
  forgetSessionDelta,
  sessionsWithDeltaBase,
} from "../util/sessionDelta";
import { stampedSessionId } from "./middleware";
import { closeRuntime, emptyRuntime, switchSession } from "./runtimesSlice";
import {
  scopeFor,
  selectRuntime,
  selectScopedRoot,
  withSession,
} from "./scope";
import { windowFieldsOf } from "./runtime";

let counter = 0;

function setup() {
  const ideMessenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger });
  // The first session of every store shares one module-level aborter that a
  // test may abort: start on a session of our own
  store.dispatch(switchSession({ to: `first-${++counter}` }));
  return { store, ideMessenger, extra: { ideMessenger } };
}

describe("a session scope", () => {
  afterEach(() => {
    for (const id of sessionsWithDeltaBase()) forgetSessionDelta(id);
  });

  it("stamps session actions with its session id and leaves the rest alone", () => {
    const { store, extra } = setup();
    const seen: unknown[] = [];
    const scope = scopeFor(
      { getState: store.getState, dispatch: (a) => seen.push(a) },
      "A",
      extra,
    );
    scope.dispatch(setActive());
    scope.dispatch({ type: "session/setActive", meta: { other: 1 } });
    scope.dispatch({ type: "ui/something" });
    scope.dispatch(setAllSessionMetadata([]));
    expect(stampedSessionId(seen[0] as never)).toBe("A");
    // meta is merged, not replaced
    expect((seen[1] as { meta: object }).meta).toEqual({
      other: 1,
      sessionId: "A",
    });
    // another slice's action and a window action of the session slice
    expect(stampedSessionId(seen[2] as never)).toBeUndefined();
    expect(stampedSessionId(seen[3] as never)).toBeUndefined();
  });

  it("runs a thunk function under the scope, with the session id as extra", () => {
    const { store, extra } = setup();
    const A = store.getState().session.id;
    let got: { sessionId?: string; id?: string } = {};
    store.dispatch(
      withSession(A, (_dispatch, getState, e) => {
        got = { sessionId: e.sessionId, id: getState().session.id };
      }),
    );
    expect(got).toEqual({ sessionId: A, id: A });
    void extra;
  });

  it("routes a stamped action to the parked runtime and not the shown one", () => {
    const { store, extra } = setup();
    const A = store.getState().session.id;
    store.dispatch(setActive());
    store.dispatch(switchSession({}));
    const B = store.getState().session.id;
    expect(B).not.toBe(A);
    expect(store.getState().runtimes.parked[A]).toBeDefined();
    expect(store.getState().session.isStreaming).toBe(false);

    const scopeA = scopeFor(store, A, extra);
    scopeA.dispatch(setInactive());
    expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(false);
    scopeA.dispatch(setActive());
    expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(true);
    // B, on screen, did not move
    expect(store.getState().session.isStreaming).toBe(false);
    expect(store.getState().session.id).toBe(B);
  });

  it("a thunk started in A keeps writing to A after switchSession", async () => {
    const { store } = setup();
    const A = store.getState().session.id;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const started = store.dispatch(
      withSession(A, async (dispatch, getState) => {
        dispatch(setActive());
        await gate;
        dispatch(updateSessionTitle("title from A's thunk"));
        return getState().session.id;
      }),
    );
    store.dispatch(switchSession({ to: "B" }));
    release();
    expect(await started).toBe(A);
    expect(selectRuntime(store.getState(), A)?.title).toBe(
      "title from A's thunk",
    );
    expect(store.getState().session.title).not.toBe("title from A's thunk");
    expect(store.getState().session.id).toBe("B");
  });

  it("scoped getState reads the parked runtime under the window's fields", () => {
    const { store } = setup();
    const A = store.getState().session.id;
    store.dispatch(setActive());
    store.dispatch(switchSession({ to: "B" }));
    store.dispatch(setAllSessionMetadata([{ sessionId: "m" } as never]));
    const root = store.getState();
    const scoped = selectScopedRoot(root, A);
    expect(scoped.session.id).toBe(A);
    expect(scoped.session.isStreaming).toBe(true);
    expect(scoped.session.allSessionMetadata).toBe(
      root.session.allSessionMetadata,
    );
    // The shown session is the root itself; the overlay is cached per root
    expect(selectScopedRoot(root, "B")).toBe(root);
    expect(selectScopedRoot(root, A)).toBe(scoped);
    expect(Object.keys(windowFieldsOf(scoped.session)).sort()).toEqual(
      Object.keys(windowFieldsOf(root.session)).sort(),
    );
  });
});

describe("a closed session (tombstone)", () => {
  it("drops a late action: it is not applied to the shown session", () => {
    const { store, extra } = setup();
    const A = store.getState().session.id;
    store.dispatch(setActive());
    store.dispatch(switchSession({ to: "B" }));
    const scopeA = scopeFor(store, A, extra);
    expect(scopeA.isLive()).toBe(true);

    expect(store.dispatch(closeRuntime(A, "closed by the test"))).toBe(true);
    expect(scopeA.isLive()).toBe(false);
    expect(store.getState().runtimes.parked[A]).toBeUndefined();
    expect(store.getState().runtimes.closed).toContain(A);

    const before = store.getState();
    scopeA.dispatch(setActive());
    scopeA.dispatch(updateSessionTitle("late"));
    const after = store.getState();
    expect(after).toBe(before);
    expect(after.session.isStreaming).toBe(false);
    expect(after.session.title).not.toBe("late");
  });

  it("reads as empty with an aborted aborter, so a thunk in flight exits", () => {
    const { store, extra } = setup();
    const A = store.getState().session.id;
    store.dispatch(setActive());
    store.dispatch(switchSession({ to: "B" }));
    store.dispatch(closeRuntime(A, "closed"));
    const scoped = scopeFor(store, A, extra).getState();
    expect(scoped.session.id).toBe(A);
    expect(scoped.session.history).toEqual([]);
    expect(scoped.session.streamAborter.signal.aborted).toBe(true);
  });

  it("closeRuntime aborts the stream, ends its Loop workers and forgets its delta base", () => {
    const { store } = setup();
    const A = store.getState().session.id;
    const aborter = store.getState().session.streamAborter;
    store.dispatch(setActive());
    store.dispatch(switchSession({ to: "B" }));
    const worker = new AbortController();
    const other = new AbortController();
    registerLoopWorker(A, "1", worker);
    registerLoopWorker("B", "1", other);

    expect(store.dispatch(closeRuntime(A, "closed"))).toBe(true);
    expect(aborter.signal.aborted).toBe(true);
    expect(worker.signal.aborted).toBe(true);
    expect(other.signal.aborted).toBe(false);
    expect(sessionsWithDeltaBase()).not.toContain(A);
  });

  it("does not close the session on screen or one that is not open", () => {
    const { store } = setup();
    const A = store.getState().session.id;
    expect(store.dispatch(closeRuntime(A, "x"))).toBe(false);
    expect(store.dispatch(closeRuntime("nope", "x"))).toBe(false);
    expect(store.getState().session.id).toBe(A);
  });
});

describe("switchSession", () => {
  it("parks the shown runtime with its own aborter and shows a new empty one", () => {
    const { store } = setup();
    const A = store.getState().session.id;
    const aborter = store.getState().session.streamAborter;
    store.dispatch(setActive());
    const lastBefore = store.getState().session.lastSessionId;
    store.dispatch(switchSession({}));
    const state = store.getState();
    expect(state.runtimes.parked[A].streamAborter).toBe(aborter);
    expect(aborter.signal.aborted).toBe(false);
    expect(state.session.id).not.toBe(A);
    expect(state.session.history).toEqual([]);
    expect(state.session.isStreaming).toBe(false);
    expect(state.session.streamAborter).not.toBe(aborter);
    expect(state.session.lastSessionId).toBe(A);
    void lastBefore;
  });

  it("brings a parked session back as it was, and removes it from parked", () => {
    const { store } = setup();
    const A = store.getState().session.id;
    store.dispatch(setActive());
    store.dispatch(updateSessionTitle("A's title"));
    store.dispatch(switchSession({ to: "B" }));
    store.dispatch(updateSessionTitle("B's title"));
    store.dispatch(setActive());
    store.dispatch(switchSession({ to: A }));
    const state = store.getState();
    expect(state.session.id).toBe(A);
    expect(state.session.title).toBe("A's title");
    expect(state.session.isStreaming).toBe(true);
    expect(state.runtimes.parked[A]).toBeUndefined();
    expect(state.runtimes.parked["B"].title).toBe("B's title");
  });

  it("drops an empty session it leaves instead of parking it", () => {
    const { store } = setup();
    const A = store.getState().session.id;
    store.dispatch(switchSession({ to: "B" }));
    expect(store.getState().runtimes.parked[A]).toBeUndefined();
    expect(store.getState().runtimes.closed).toContain(A);
  });

  it("switching to the shown session changes nothing", () => {
    const { store } = setup();
    const before = store.getState();
    store.dispatch(switchSession({ to: before.session.id }));
    expect(store.getState()).toBe(before);
  });

  it("emptyRuntime is a new session under the id it is given", () => {
    const { store } = setup();
    const runtime = emptyRuntime(windowFieldsOf(store.getState().session), "Z");
    expect(runtime.id).toBe("Z");
    expect(runtime.history).toEqual([]);
    expect(runtime.streamAborter.signal.aborted).toBe(false);
  });

  it("does not end another session's Loop workers", () => {
    const { store } = setup();
    const worker = new AbortController();
    registerLoopWorker("somebody-else", "1", worker);
    store.dispatch(setActive());
    store.dispatch(switchSession({}));
    store.dispatch(switchSession({}));
    expect(worker.signal.aborted).toBe(false);
  });
});
