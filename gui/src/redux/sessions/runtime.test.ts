import { createAction } from "@reduxjs/toolkit";
import { afterEach, describe, expect, it } from "vitest";
import {
  INITIAL_SESSION_STATE,
  sessionSlice,
  type SessionState,
} from "../slices/sessionSlice";
import {
  extractRuntime,
  installRuntime,
  registerRuntimeCase,
  RUNTIME_FIELDS,
  SESSION_FIELD_SCOPE,
  WINDOW_FIELDS,
  windowFieldsOf,
} from "./runtime";

const ALL_FIELDS = Object.keys(SESSION_FIELD_SCOPE) as (keyof SessionState)[];

/** A state where every classified field holds a value unique to `label` */
function fullState(label: string): SessionState {
  const state = Object.fromEntries(
    ALL_FIELDS.map((k) => [k, { field: k, of: label }]),
  ) as unknown as SessionState;
  state.streamAborter = new AbortController();
  return state;
}

/** A state with only the required fields, as a new session has */
function sparseState(): SessionState {
  return { ...INITIAL_SESSION_STATE, streamAborter: new AbortController() };
}

describe("SESSION_FIELD_SCOPE", () => {
  it("classifies every field of a new session", () => {
    for (const k of Object.keys(INITIAL_SESSION_STATE)) {
      expect(SESSION_FIELD_SCOPE).toHaveProperty(k);
    }
  });

  it("splits the fields into two disjoint lists", () => {
    expect([...WINDOW_FIELDS, ...RUNTIME_FIELDS].sort()).toEqual(
      [...ALL_FIELDS].sort(),
    );
    expect(WINDOW_FIELDS).toContain("allSessionMetadata");
    expect(WINDOW_FIELDS).toContain("lastSessionIdByWorkspace");
    expect(RUNTIME_FIELDS).toContain("history");
    expect(RUNTIME_FIELDS).toContain("streamAborter");
    expect(RUNTIME_FIELDS).toContain("run");
    expect(RUNTIME_FIELDS).toContain("modelTitle");
  });
});

describe("extractRuntime and installRuntime", () => {
  it("extracts every session field by reference and no window field", () => {
    const a = fullState("A");
    const rt = extractRuntime(a);
    for (const k of RUNTIME_FIELDS) expect(rt[k]).toBe(a[k]);
    for (const k of WINDOW_FIELDS) expect(rt).not.toHaveProperty(k);
  });

  it("round-trips every field", () => {
    const a = fullState("A");
    const back = installRuntime(a, extractRuntime(a));
    expect(back).not.toBe(a);
    for (const k of ALL_FIELDS) expect(back[k]).toBe(a[k]);
    expect(Object.keys(back).sort()).toEqual(Object.keys(a).sort());
  });

  it("keeps the window fields of the slot and takes the session's own", () => {
    const a = fullState("A");
    const b = fullState("B");
    const shown = installRuntime(b, extractRuntime(a));
    for (const k of WINDOW_FIELDS) expect(shown[k]).toBe(b[k]);
    for (const k of RUNTIME_FIELDS) expect(shown[k]).toBe(a[k]);
  });

  it("leaves none of the replaced session's fields behind", () => {
    const a = sparseState();
    const b = fullState("B");
    const shown = installRuntime(b, extractRuntime(a));
    for (const k of RUNTIME_FIELDS) {
      if (k in a) expect(shown[k]).toBe(a[k]);
      else expect(shown).not.toHaveProperty(k);
    }
  });

  it("changes neither argument", () => {
    const a = Object.freeze(fullState("A"));
    const b = Object.freeze(fullState("B"));
    const rt = Object.freeze(extractRuntime(a));
    expect(() => installRuntime(b, rt)).not.toThrow();
    expect(windowFieldsOf(b)).toEqual(
      Object.fromEntries(WINDOW_FIELDS.map((k) => [k, b[k]])),
    );
  });
});

describe("streamAborter", () => {
  it("moves a live controller with its runtime, never a copy", () => {
    const a = fullState("A");
    const live = a.streamAborter;
    const shown = installRuntime(fullState("B"), extractRuntime(a));
    expect(shown.streamAborter).toBe(live);
    // Stop on the shown copy reaches the stream that holds the signal
    shown.streamAborter.abort();
    expect(live.signal.aborted).toBe(true);
  });

  it("does not abort the controller of the session it replaces", () => {
    const b = fullState("B");
    installRuntime(b, extractRuntime(fullState("A")));
    expect(b.streamAborter.signal.aborted).toBe(false);
  });

  it("never installs an aborted controller", () => {
    const a = fullState("A");
    const fired = a.streamAborter;
    fired.abort();
    const rt = extractRuntime(a);
    const shown = installRuntime(fullState("B"), rt);
    expect(shown.streamAborter).not.toBe(fired);
    expect(shown.streamAborter.signal.aborted).toBe(false);
    // The runtime itself keeps the controller it had
    expect(rt.streamAborter).toBe(fired);
  });
});

describe("registerRuntimeCase", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
  });

  const setTitle = createAction<string>("test/runtimeSetTitle");

  it("adds a case to the session reducer, even after it was built", () => {
    const reducer = sessionSlice.reducer;
    // Build the slice reducer before the case is registered
    const before = reducer(sparseState(), setTitle("ignored"));
    expect(before.title).toBe(INITIAL_SESSION_STATE.title);

    cleanups.push(
      registerRuntimeCase(setTitle, (state, action) => {
        state.title = action.payload;
      }),
    );
    expect(reducer(sparseState(), setTitle("from a case")).title).toBe(
      "from a case",
    );
  });

  it("stops running once removed", () => {
    const remove = registerRuntimeCase(setTitle, (state, action) => {
      state.title = action.payload;
    });
    remove();
    expect(sessionSlice.reducer(sparseState(), setTitle("removed")).title).toBe(
      INITIAL_SESSION_STATE.title,
    );
  });

  it("takes one case per action type, so import order cannot matter", () => {
    const first = (state: SessionState) => {
      state.title = "first";
    };
    cleanups.push(registerRuntimeCase(setTitle, first));
    expect(() =>
      registerRuntimeCase(setTitle, (state) => {
        state.title = "second";
      }),
    ).toThrow(/already registered/);
    // The same reducer again is harmless (a module evaluated twice)
    expect(() => registerRuntimeCase(setTitle, first)).not.toThrow();
  });

  it("runs cases of different types independently", () => {
    const setMode = createAction<string>("test/runtimeSetModelTitle");
    cleanups.push(
      registerRuntimeCase(setMode, (state, action) => {
        state.modelTitle = action.payload;
      }),
      registerRuntimeCase(setTitle, (state, action) => {
        state.title = action.payload;
      }),
    );
    let s = sessionSlice.reducer(sparseState(), setMode("model-x"));
    s = sessionSlice.reducer(s, setTitle("t"));
    expect(s.modelTitle).toBe("model-x");
    expect(s.title).toBe("t");
  });
});
