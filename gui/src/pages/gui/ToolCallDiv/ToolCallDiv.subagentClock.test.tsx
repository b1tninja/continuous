import { act, screen } from "@testing-library/react";
import type { ToolCallState } from "core";
import { BuiltInToolNames } from "core/tools/builtIn";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetSubagentActivity,
  noteSubagentActivity,
} from "../../../util/subagents/lastActivity";
import { renderWithProviders } from "../../../util/test/render";
import { ToolCallDiv } from "./index";

vi.mock("../../../util/subagents/registry", () => ({
  stopSubagentRun: vi.fn(),
  answerSubagentApproval: vi.fn(),
}));

const ID = "sub-1";

function subagentCall(startedAt: number): ToolCallState {
  const args = {
    agent: "Explore",
    description: "find foo",
    prompt: "Find foo",
  };
  return {
    toolCallId: ID,
    status: "calling",
    startedAt,
    parsedArgs: args,
    toolCall: {
      id: ID,
      type: "function",
      function: {
        name: BuiltInToolNames.Subagent,
        arguments: JSON.stringify(args),
      },
    },
    subagent: {
      agent: "Explore",
      prompt: args.prompt,
      description: args.description,
      status: "running",
      toolCalls: [],
      text: "",
      startedAt,
    },
  };
}

describe("a running subagent in the conversation", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  });
  afterEach(() => {
    forgetSubagentActivity(ID);
    vi.useRealTimers();
  });

  it("puts its clock beside the message time, not in the card", async () => {
    const start = Date.now();
    noteSubagentActivity(ID, start);
    await renderWithProviders(
      <ToolCallDiv toolCallStates={[subagentCall(start)]} historyIndex={1} />,
    );
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    const clock = screen.getByTestId(`subagent-timing-${ID}`);
    expect(clock.textContent).toBe("5 s · last 5 s");

    // the same row as the message time, and outside the card
    const row = screen.getByTestId("message-time").parentElement!;
    expect(row.contains(clock)).toBe(true);
    const card = screen.getByTestId(`subagent-card-${ID}`);
    expect(card.contains(clock)).toBe(false);
  });

  it("does not also draw the generic run-time counter", async () => {
    const start = Date.now();
    await renderWithProviders(
      <ToolCallDiv toolCallStates={[subagentCall(start)]} historyIndex={1} />,
    );
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByTestId("tool-call-running-time")).toBeNull();
    expect(screen.getAllByTestId(`subagent-timing-${ID}`)).toHaveLength(1);
  });

  it("shows no 'nothing new' line in the card after a long silence", async () => {
    const start = Date.now();
    noteSubagentActivity(ID, start);
    await renderWithProviders(
      <ToolCallDiv toolCallStates={[subagentCall(start)]} historyIndex={1} />,
    );
    await act(async () => {
      vi.advanceTimersByTime(130_000);
    });
    expect(screen.queryByTestId(`subagent-quiet-${ID}`)).toBeNull();
    expect(screen.getByTestId(`subagent-timing-${ID}`).title).toContain(
      "Nothing new for a while",
    );
  });
});
