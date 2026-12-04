import { describe, expect, it } from "vitest";
import { AGENT_STATE_MAP, mapAgentState } from "./stateMap";
import { TERMINAL_AGENT_STATES, type AgentState } from "./types";

const ALL_STATES: AgentState[] = [
  "running",
  "waiting-approval",
  "blocked",
  "done",
  "failed",
  "stopped",
  "over-budget",
];

describe("AGENT_STATE_MAP", () => {
  it("maps every registry state", () => {
    expect(Object.keys(AGENT_STATE_MAP).sort()).toEqual([...ALL_STATES].sort());
    for (const state of ALL_STATES) {
      const m = mapAgentState(state);
      expect(m.mcpTask).toBeTruthy();
      expect(m.a2aTask).toBeTruthy();
    }
  });

  it("lists every terminal state among the mapped ones", () => {
    for (const s of TERMINAL_AGENT_STATES) expect(ALL_STATES).toContain(s);
  });

  it("gives a stop reason only to states that end a turn", () => {
    for (const s of ["running", "waiting-approval", "blocked"] as const) {
      expect(AGENT_STATE_MAP[s].acpStopReason).toBeNull();
    }
    expect(AGENT_STATE_MAP.done.acpStopReason).toBe("end_turn");
    expect(AGENT_STATE_MAP.stopped.acpStopReason).toBe("cancelled");
  });

  it("reads a failure as a failure in both task vocabularies", () => {
    expect(AGENT_STATE_MAP.failed.mcpTask).toBe("failed");
    expect(AGENT_STATE_MAP["over-budget"].a2aTask).toBe("failed");
  });

  it("raises a blocked agent to input_required only when the person is the wait", () => {
    expect(mapAgentState("blocked", "slot").mcpTask).toBe("working");
    expect(mapAgentState("blocked", "dependency").a2aTask).toBe("working");
    expect(mapAgentState("blocked", "question").mcpTask).toBe("input_required");
    expect(mapAgentState("blocked", "approval").a2aTask).toBe("input_required");
    expect(mapAgentState("running", "question").mcpTask).toBe("working");
  });
});
