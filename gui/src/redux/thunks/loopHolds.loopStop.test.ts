import { createLoop, startItemRun } from "core/util/loopMode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEmptyRootState } from "../../util/test/mockStore";
import { RootState } from "../store";
import { endRunAtTurnLimit } from "./loopHolds";

const NOW = new Date("2026-11-09T10:00:00Z");

// The loop is clocked from NOW: the checks read the real clock, so pin it
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});
const PLAN = {
  items: [{ id: "1", text: "Fix it", status: "pending" as const }],
  updatedAt: NOW.toISOString(),
};

/** A running item with `used` tokens since the loop started, and a loop limit. */
function setup(used: number, limits: { maxTokens?: number }) {
  const state = getEmptyRootState();
  const created = createLoop(PLAN, { now: NOW, sessionTokens: 0 });
  const loop = startItemRun(
    { ...created, budget: { ...created.budget, ...limits } },
    "1",
    0,
    NOW,
    { sessionTokens: 0 },
  );
  let current: RootState = {
    ...state,
    session: {
      ...state.session,
      loop,
      history: [],
      taskPlan: PLAN,
      usage: { promptTokens: used, completionTokens: 0 } as any,
    },
  };
  const dispatch = vi.fn((action: any) => {
    if (action.type === "session/setLoop") {
      current = {
        ...current,
        session: { ...current.session, loop: action.payload },
      };
    }
    return action;
  });
  return { dispatch, getState: () => current };
}

describe("endRunAtTurnLimit and the loop's own limits", () => {
  it("stops the loop before the next request once a loop limit is reached, naming it", () => {
    const { dispatch, getState } = setup(12_000, { maxTokens: 10_000 });
    expect(endRunAtTurnLimit(dispatch as any, getState)).toBe(true);
    const loop = getState().session.loop!;
    expect(loop.status).toBe("stopped");
    expect(loop.stopReason).toBe("tokens");
    expect(loop.stopBudget).toEqual({
      kind: "tokens",
      used: 12_000,
      max: 10_000,
    });
  });

  it("lets a loop under its limits go on", () => {
    const { dispatch, getState } = setup(7_000, { maxTokens: 10_000 });
    expect(endRunAtTurnLimit(dispatch as any, getState)).toBe(false);
    expect(getState().session.loop!.status).toBe("running");
  });
});
