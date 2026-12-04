/**
 * One table from the registry's `AgentState` to the other vocabularies a
 * session handle is read in (ROADMAP O34): the ACP `stopReason` of a prompt,
 * the MCP task states and the A2A task states. The word lists come from
 * `plans/agent-interop.md` and `plans/agent-interop-acp.md`; a state added to
 * `AgentState` fails the type check here until it is mapped.
 */
import type { AgentState, BlockedOnKind } from "./types";

export type AcpStopReason =
  "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";

export type McpTaskState =
  "working" | "input_required" | "completed" | "failed" | "cancelled";

export type A2aTaskState =
  | "submitted"
  | "working"
  | "input_required"
  | "auth_required"
  | "completed"
  | "failed"
  | "canceled"
  | "rejected";

export interface AgentStateMapping {
  /**
   * `null` while the turn has not ended, and for a failure: ACP answers a
   * failed prompt with an error, not a stop reason.
   */
  acpStopReason: AcpStopReason | null;
  mcpTask: McpTaskState;
  a2aTask: A2aTaskState;
}

export const AGENT_STATE_MAP: Readonly<Record<AgentState, AgentStateMapping>> =
  {
    running: { acpStopReason: null, mcpTask: "working", a2aTask: "working" },
    "waiting-approval": {
      acpStopReason: null,
      mcpTask: "input_required",
      a2aTask: "input_required",
    },
    // Blocked on a slot, a dependency or a budget is still work in progress
    // from the outside; `mapAgentState` raises it when the person is the wait.
    blocked: { acpStopReason: null, mcpTask: "working", a2aTask: "working" },
    done: {
      acpStopReason: "end_turn",
      mcpTask: "completed",
      a2aTask: "completed",
    },
    failed: { acpStopReason: null, mcpTask: "failed", a2aTask: "failed" },
    stopped: {
      acpStopReason: "cancelled",
      mcpTask: "cancelled",
      a2aTask: "canceled",
    },
    "over-budget": {
      acpStopReason: "max_tokens",
      mcpTask: "failed",
      a2aTask: "failed",
    },
  };

/** A blocked agent waits on the person only for an approval or a question. */
export function mapAgentState(
  state: AgentState,
  blockedOn?: BlockedOnKind,
): AgentStateMapping {
  const mapping = AGENT_STATE_MAP[state];
  if (
    state === "blocked" &&
    (blockedOn === "approval" || blockedOn === "question")
  ) {
    return { ...mapping, mcpTask: "input_required", a2aTask: "input_required" };
  }
  return mapping;
}
