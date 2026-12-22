import { act, render, screen } from "@testing-library/react";
import type { SubagentRunState, ToolCallState } from "core";
import { BuiltInToolNames } from "core/tools/builtIn";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetSubagentActivity,
  noteSubagentActivity,
} from "../../../util/subagents/lastActivity";
import { SubagentClock } from "./SubagentClock";

const ID = "call-1";

function callWith(run: Partial<SubagentRunState> | undefined): ToolCallState {
  return {
    toolCallId: ID,
    status: "calling",
    parsedArgs: {},
    toolCall: {
      id: ID,
      type: "function",
      function: { name: BuiltInToolNames.Subagent, arguments: "{}" },
    },
    subagent: run && {
      agent: "Explore",
      prompt: "p",
      status: "running",
      toolCalls: [],
      text: "",
      ...run,
    },
  };
}

const el = () => screen.getByTestId(`subagent-timing-${ID}`);

describe("SubagentClock", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  });
  afterEach(() => {
    forgetSubagentActivity(ID);
    vi.useRealTimers();
  });

  it("shows run time and the time since the last activity, ticking each second", () => {
    const start = Date.now();
    noteSubagentActivity(ID, start);
    render(<SubagentClock toolCallState={callWith({ startedAt: start })} />);
    expect(el().textContent).toBe("0 s · last 0 s");
    act(() => {
      vi.advanceTimersByTime(12_000);
    });
    expect(el().textContent).toBe("12 s · last 12 s");
  });

  it("a fresh activity brings the last-activity part back to zero", () => {
    const start = Date.now();
    noteSubagentActivity(ID, start);
    render(<SubagentClock toolCallState={callWith({ startedAt: start })} />);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    noteSubagentActivity(ID, Date.now());
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(el().textContent).toBe("32 s · last 2 s");
  });

  it("keeps the same structure and tabular digits so a tick moves nothing", () => {
    const start = Date.now();
    noteSubagentActivity(ID, start);
    render(<SubagentClock toolCallState={callWith({ startedAt: start })} />);
    const shape = () => el().innerHTML.replace(/\d+/g, "N");
    const before = shape();
    expect(el().className).toContain("tabular-nums");
    expect(el().className).toContain("whitespace-nowrap");
    act(() => {
      vi.advanceTimersByTime(7_000);
    });
    expect(shape()).toBe(before);
    // each part has room for its usual length
    for (const part of Array.from(el().querySelectorAll("span.inline-block"))) {
      expect(part.className).toMatch(/min-w-\[\d+ch\]/);
    }
  });

  it("a long silence changes a colour and a tooltip, and adds no visible line", () => {
    const start = Date.now();
    noteSubagentActivity(ID, start);
    render(<SubagentClock toolCallState={callWith({ startedAt: start })} />);
    const lines = () => el().parentElement!.children.length;
    const before = lines();
    expect(screen.getByTestId(`subagent-last-${ID}`).className).not.toContain(
      "text-warning",
    );
    act(() => {
      vi.advanceTimersByTime(130_000);
    });
    expect(el().textContent).toContain("2 min 10 s · last 2 min 10 s");
    expect(screen.getByTestId(`subagent-last-${ID}`).className).toContain(
      "text-warning",
    );
    expect(el().title).toContain("Nothing new for a while");
    expect(el().title).toContain("Stop ends this run");
    // nothing was added beside it: the hint is in the tooltip and for readers
    expect(lines()).toBe(before);
    expect(el().querySelector(".sr-only")?.textContent).toContain(
      "Stop ends this run",
    );
  });

  it("a run with no recorded activity shows the run time alone", () => {
    const start = Date.now();
    render(<SubagentClock toolCallState={callWith({ startedAt: start })} />);
    expect(el().textContent).toBe("0 s");
  });

  it("a finished run shows nothing beside the time, and no timer runs", () => {
    const start = Date.now();
    const spy = vi.spyOn(globalThis, "setInterval");
    render(
      <SubagentClock
        toolCallState={callWith({
          status: "completed",
          startedAt: start,
          endedAt: start + 42_000,
        })}
      />,
    );
    expect(screen.queryByTestId(`subagent-timing-${ID}`)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("with showTotal a finished run shows how long it took", () => {
    const start = Date.now();
    render(
      <SubagentClock
        showTotal
        toolCallState={callWith({
          status: "completed",
          startedAt: start,
          endedAt: start + 42_000,
        })}
      />,
    );
    expect(el().textContent).toBe("42 s");
  });

  it("nothing for a call whose run has not started", () => {
    render(<SubagentClock toolCallState={callWith(undefined)} />);
    expect(screen.queryByTestId(`subagent-timing-${ID}`)).toBeNull();
  });
});
