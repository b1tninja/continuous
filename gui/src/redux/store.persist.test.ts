import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { persistStore } from "redux-persist";
import { MockIdeMessenger } from "../context/MockIdeMessenger";
import { switchSession } from "./sessions/runtimesSlice";
import { registerRuntimeCase } from "./sessions/runtime";
import { createAction } from "@reduxjs/toolkit";
import { setActive, updateSessionTitle } from "./slices/sessionSlice";
import { migrations, setupStore } from "./store";

const KEY = "persist:root";

function stored(): Record<string, unknown> {
  const raw = localStorage.getItem(KEY);
  if (!raw) return {};
  const outer = JSON.parse(raw) as Record<string, string>;
  return Object.fromEntries(
    Object.entries(outer).map(([k, v]) => [k, JSON.parse(v)]),
  );
}

async function bootstrapped(persistor: ReturnType<typeof persistStore>) {
  await new Promise<void>((resolve) => {
    if (persistor.getState().bootstrapped) return resolve();
    const off = persistor.subscribe(() => {
      if (persistor.getState().bootstrapped) {
        off();
        resolve();
      }
    });
  });
}

const setRun = createAction("session/testSetRun");

describe("what is persisted", () => {
  let unregister: () => void;
  beforeEach(() => {
    localStorage.clear();
    unregister = registerRuntimeCase(setRun, (state) => {
      state.run = { pauseRequested: true };
    });
  });
  afterEach(() => unregister());

  it("never writes the parked map, and does not write `run`", async () => {
    const store = setupStore({ ideMessenger: new MockIdeMessenger() });
    const persistor = persistStore(store);
    await bootstrapped(persistor);

    store.dispatch(updateSessionTitle("title of A"));
    store.dispatch(setActive());
    store.dispatch(setRun());
    const A = store.getState().session.id;
    expect(store.getState().session.run).toEqual({ pauseRequested: true });
    store.dispatch(switchSession({ to: "B" }));
    expect(store.getState().runtimes.parked[A]).toBeDefined();
    store.dispatch(setRun());
    await persistor.flush();

    const written = stored();
    expect(Object.keys(written)).not.toContain("runtimes");
    // B's session is on screen; neither it nor the parked A leaks `run`
    const session = written.session as Record<string, unknown>;
    expect(session).toBeDefined();
    expect(session.id).toBe("B");
    expect(Object.keys(session)).not.toContain("run");
    expect(localStorage.getItem(KEY)).not.toContain("title of A");
    expect((written._persist as { version: number }).version).toBe(4);
  });

  it("keeps the state an older build saved", async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        session: JSON.stringify({
          id: "stored-session",
          title: "Stored",
          mode: "plan",
        }),
        ui: JSON.stringify({
          toolSettings: { read_file: "allowedWithoutPermission" },
        }),
        _persist: JSON.stringify({ version: 3, rehydrated: true }),
      }),
    );
    const store = setupStore({ ideMessenger: new MockIdeMessenger() });
    const persistor = persistStore(store);
    await bootstrapped(persistor);

    const state = store.getState();
    expect(state.session.id).toBe("stored-session");
    expect(state.session.title).toBe("Stored");
    expect(state.session.mode).toBe("plan");
    expect(state.ui.toolSettings).toEqual({
      read_file: "allowedWithoutPermission",
    });
    expect(state.runtimes.parked).toEqual({});
  });

  it("the version 4 migration returns the state as it is", () => {
    const old = { session: { id: "x" }, ui: {}, _persist: { version: 3 } };
    expect(migrations["4"](old as never)).toBe(old);
  });
});
