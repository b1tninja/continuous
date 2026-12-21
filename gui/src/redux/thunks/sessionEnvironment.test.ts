import type { SessionEnvironment } from "core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { environmentInUse } from "../util/environmentInUse";
import {
  ensureSessionEnvironment,
  needsSessionEnvironment,
  recordEnvironmentNotices,
  resetSessionEnvironmentFreeze,
} from "./sessionEnvironment";

const ENV = {
  snapshot: { version: 1 },
  detail: "standard",
  strings: { systemLine: "S", toolSentence: "T", firstMessageBlock: "U" },
} as unknown as SessionEnvironment;

function setup(
  environment?: SessionEnvironment,
  answer: unknown = { status: "success", content: ENV },
) {
  const base = getEmptyRootState();
  let state: RootState = {
    ...base,
    session: { ...base.session, id: "s1", environment },
  };
  const request = vi.fn(async () => answer);
  const dispatch = vi.fn((action: { type: string; payload: unknown }) => {
    if (action.type === "session/setSessionEnvironment") {
      state = {
        ...state,
        session: { ...state.session, environment: action.payload as never },
      };
    }
    if (action.type === "session/setEnvironmentOff") {
      state = {
        ...state,
        session: { ...state.session, environmentOff: action.payload as never },
      };
    }
    return action;
  });
  return {
    getState: () => state,
    dispatch,
    request,
    run: () =>
      ensureSessionEnvironment(
        () => state,
        dispatch as never,
        { request } as never,
      ),
  };
}

beforeEach(() => resetSessionEnvironmentFreeze());

describe("ensureSessionEnvironment", () => {
  it("asks core once for a new session and stores the answer", async () => {
    const t = setup();
    expect(needsSessionEnvironment(t.getState())).toBe(true);
    await t.run();
    await t.run();
    expect(t.request).toHaveBeenCalledTimes(1);
    expect(t.request).toHaveBeenCalledWith("environment/session", {
      saved: undefined,
    });
    expect(t.getState().session.environment).toBe(ENV);
    expect(needsSessionEnvironment(t.getState())).toBe(false);
  });

  it("sends a resumed session's environment back to freeze its shell, and keeps its texts", async () => {
    const saved = {
      ...ENV,
      strings: { ...ENV.strings!, firstMessageBlock: "SAVED" },
    };
    // Core answers with the same environment when nothing changed
    const t = setup(saved, { status: "success", content: { ...saved } });
    await t.run();
    expect(t.request).toHaveBeenCalledWith("environment/session", { saved });
    expect(t.dispatch).not.toHaveBeenCalled();
    expect(t.getState().session.environment).toBe(saved);
  });

  it("asks again for a session after another session was asked about, so core freezes its shell again", async () => {
    const t = setup();
    await t.run();
    const a = t.getState();
    const b = { ...a, session: { ...a.session, id: "s2" } } as RootState;
    expect(needsSessionEnvironment(b)).toBe(true);
    await ensureSessionEnvironment(
      () => b,
      t.dispatch as never,
      { request: t.request } as never,
    );
    expect(needsSessionEnvironment(b)).toBe(false);
    // Back to the first session: core holds the second one's shell now
    expect(needsSessionEnvironment(a)).toBe(true);
    await ensureSessionEnvironment(
      () => a,
      t.dispatch as never,
      { request: t.request } as never,
    );
    expect(t.request).toHaveBeenCalledTimes(3);
    expect(t.request).toHaveBeenLastCalledWith("environment/session", {
      saved: ENV,
    });
  });

  it("goes without when core cannot answer, and does not ask again", async () => {
    const t = setup(undefined, { status: "error", error: "no" });
    await t.run();
    await t.run();
    expect(t.request).toHaveBeenCalledTimes(1);
    expect(t.getState().session.environment).toBeUndefined();
  });
});

describe("the rollback switch and a resume elsewhere", () => {
  it("when core says the disclosure is off, the session keeps its saved environment and does not use it", async () => {
    const t = setup(ENV, {
      status: "success",
      content: { off: true, source: "CONTINUOUS_ENV_DISCLOSURE=legacy" },
    });
    await t.run();
    expect(t.getState().session.environment).toBe(ENV);
    expect(t.getState().session.environmentOff).toBe(
      "CONTINUOUS_ENV_DISCLOSURE=legacy",
    );
    expect(environmentInUse(t.getState().session)).toBeUndefined();
  });

  it("a change notice core left pending goes on the newest user message once", async () => {
    const moved = {
      ...ENV,
      snapshot: { version: 1, localDay: "2026-11-12" },
      pendingUpdate: "MOVED",
    } as unknown as SessionEnvironment;
    const t = setup(moved, { status: "success", content: moved });
    await t.run();
    const base = t.getState();
    const state = {
      ...base,
      session: {
        ...base.session,
        history: [
          { message: { role: "user", content: "hi" }, contextItems: [] },
        ],
      },
    } as unknown as RootState;
    const dispatch = vi.fn((a: { payload: SessionEnvironment }) => a);
    expect(
      recordEnvironmentNotices(() => state, dispatch as never, "2026-11-12", 1),
    ).toBe(true);
    const saved = dispatch.mock.calls[0][0].payload;
    expect(saved.pendingUpdate).toBeUndefined();
    expect(saved.notices).toEqual([
      { userTurn: 0, localDay: "2026-11-12", text: "MOVED", kind: "change" },
    ]);
  });
});
