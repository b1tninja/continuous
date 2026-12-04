import type { ToolCallState } from "core";
import { describe, expect, it } from "vitest";
import { approvalAnnouncement } from "./toolCallAnnouncement";

const call = (command: string) =>
  ({
    toolCall: { function: { name: "run_terminal_command" } },
    parsedArgs: { command },
  }) as unknown as ToolCallState;

describe("approvalAnnouncement", () => {
  it("names the tool and the command", () => {
    expect(approvalAnnouncement([call("npm test")])).toBe(
      "Approval needed: run_terminal_command: npm test",
    );
  });

  it("writes hidden characters out as code points", () => {
    const text = approvalAnnouncement([call("echo ‮ok​")]);
    expect(text).toContain("echo ⟦U+202E⟧ok⟦U+200B⟧");
    expect(text).not.toContain("‮");
  });
});
