import type { MCPConnectionStatus } from "core";

/*
  What the card says about one MCP server. "Connected" alone misled: a server
  can be connected while every tool it has is still waiting for approval
  (TR4), and then the model is offered none of them. That case has its own
  state, derived here and nowhere else.
*/

export type McpDisplayState =
  MCPConnectionStatus | "connected-pending-approval";

export interface McpDisplayStatus {
  state: McpDisplayState;
  /** Short words for the tooltip and the dot's accessible name */
  label: string;
  /** What is wrong and the next step; only when something needs doing */
  detail?: string;
  /** Background class for the dot */
  dotClass: string;
  /** Text class for the visible badge; only when there is a badge */
  badgeClass?: string;
  /** Tools of this server that wait for approval */
  pendingCount: number;
}

const BASE: Record<MCPConnectionStatus, { label: string; dotClass: string }> = {
  connected: { label: "Active", dotClass: "bg-success" },
  connecting: { label: "Connecting", dotClass: "bg-warning" },
  "not-connected": { label: "Inactive", dotClass: "bg-description-muted" },
  disabled: { label: "Off", dotClass: "bg-description-muted" },
  authenticating: { label: "Authenticating", dotClass: "bg-warning" },
  error: { label: "Error", dotClass: "bg-error" },
};

export function describeMcpStatus(
  status: MCPConnectionStatus,
  pendingToolCount: number,
): McpDisplayStatus {
  const base = BASE[status] ?? BASE.error;
  const pending = Math.max(0, Math.floor(pendingToolCount) || 0);
  if (status === "connected" && pending > 0) {
    const tools = `${pending} tool${pending === 1 ? "" : "s"}`;
    return {
      state: "connected-pending-approval",
      label: `Connected: ${tools} waiting for your approval`,
      detail: `${pending === 1 ? "It is" : "They are"} not offered to the model until you approve ${pending === 1 ? "it" : "them"}. Use Approve all, or approve each tool below.`,
      dotClass: "bg-warning",
      badgeClass: "text-warning",
      pendingCount: pending,
    };
  }
  return {
    state: status,
    label: base.label,
    dotClass: base.dotClass,
    pendingCount: 0,
  };
}
