import { describe, expect, it } from "vitest";
import { describeMcpStatus } from "./mcpServerStatus";

describe("describeMcpStatus", () => {
  it("is green when connected and nothing waits", () => {
    const s = describeMcpStatus("connected", 0);
    expect(s.state).toBe("connected");
    expect(s.dotClass).toBe("bg-success");
    expect(s.label).toBe("Active");
    expect(s.detail).toBeUndefined();
  });

  it("is a warning, with the real count, when connected and some wait", () => {
    const s = describeMcpStatus("connected", 12);
    expect(s.state).toBe("connected-pending-approval");
    expect(s.dotClass).toBe("bg-warning");
    expect(s.label).toBe("Connected: 12 tools waiting for your approval");
    expect(s.detail).toMatch(/not offered to the model/);
    expect(s.detail).toMatch(/Approve all/);
    expect(s.pendingCount).toBe(12);
  });

  it("uses the singular for one tool", () => {
    expect(describeMcpStatus("connected", 1).label).toBe(
      "Connected: 1 tool waiting for your approval",
    );
  });

  it.each([
    ["disabled", "Off", "bg-description-muted"],
    ["error", "Error", "bg-error"],
    ["connecting", "Connecting", "bg-warning"],
    ["authenticating", "Authenticating", "bg-warning"],
    ["not-connected", "Inactive", "bg-description-muted"],
  ] as const)("%s ignores pending tools", (status, label, dot) => {
    const s = describeMcpStatus(status, 5);
    expect(s.state).toBe(status);
    expect(s.label).toBe(label);
    expect(s.dotClass).toBe(dot);
    expect(s.pendingCount).toBe(0);
  });
});
