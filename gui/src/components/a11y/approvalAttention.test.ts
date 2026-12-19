import { describe, expect, it } from "vitest";
import {
  approvalNoticeText,
  decideApprovalAttention,
  type ApprovalAttentionInput,
} from "./approvalAttention";

const a = { toolCallId: "a", toolName: "run_terminal_command" };
const b = { toolCallId: "b", toolName: "read_file" };

const base: ApprovalAttentionInput = {
  enabled: true,
  visible: false,
  pending: [a],
  notifiedCalls: new Set(),
  turnNotified: false,
};

describe("decideApprovalAttention", () => {
  it("notifies for the first pending call while the panel is hidden", () => {
    expect(decideApprovalAttention(base)).toEqual(a);
  });
  it("is silent while the panel is visible", () => {
    expect(decideApprovalAttention({ ...base, visible: true })).toBeNull();
  });
  it("is silent when the setting is off", () => {
    expect(decideApprovalAttention({ ...base, enabled: false })).toBeNull();
  });
  it("is silent when nothing is pending, as after an answer", () => {
    expect(decideApprovalAttention({ ...base, pending: [] })).toBeNull();
  });
  it("names the first of several pending calls", () => {
    expect(decideApprovalAttention({ ...base, pending: [a, b] })).toEqual(a);
  });
  it("does not notify again for the same call", () => {
    expect(
      decideApprovalAttention({ ...base, notifiedCalls: new Set(["a"]) }),
    ).toBeNull();
  });
  it("does not notify for an additional call once the turn has", () => {
    expect(
      decideApprovalAttention({
        ...base,
        pending: [a, b],
        notifiedCalls: new Set(["a"]),
        turnNotified: true,
      }),
    ).toBeNull();
  });
  it("skips a call already noticed and takes the next one when the turn has not", () => {
    expect(
      decideApprovalAttention({
        ...base,
        pending: [a, b],
        notifiedCalls: new Set(["a"]),
      }),
    ).toEqual(b);
  });
});

describe("approvalNoticeText", () => {
  it("states what is true and names only the tool", () => {
    expect(approvalNoticeText("run_terminal_command")).toBe(
      "Continuous is waiting for your approval: run_terminal_command",
    );
  });
  it("strips anything that is not a plain tool name", () => {
    expect(approvalNoticeText("x C:\\secret path")).toBe(
      "Continuous is waiting for your approval: xC:secretpath",
    );
  });
});
