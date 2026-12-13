import type { ToolCallState } from "core";
import { describe, expect, it, vi } from "vitest";
import { INITIAL_SESSION_STATE, sessionSlice } from "./sessionSlice";

type SessionState = typeof INITIAL_SESSION_STATE;
const { reducer, actions } = sessionSlice;

const start = (): SessionState => ({
  ...INITIAL_SESSION_STATE,
  history: [],
  streamAborter: new AbortController(),
});

describe("times on the chat's items (issue #1075)", () => {
  it("stamps the person's message and the reply when they are added", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0));
    let state = reducer(
      start(),
      actions.submitEditorAndInitAtIndex({ index: 0, editorState: {} }),
    );
    const sentAt = Date.now();
    expect(state.history.map((i) => i.createdAt)).toEqual([sentAt, sentAt]);

    // A thinking block and the answer after it each get their own time
    vi.setSystemTime(new Date(2026, 11, 10, 9, 1));
    state = reducer(
      state,
      actions.streamUpdate([{ role: "thinking", content: "Hmm" }]),
    );
    expect(state.history.at(-1)?.createdAt).toBe(Date.now());
    vi.useRealTimers();
  });

  it("times a tool call's run from calling to its end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0));
    const call: ToolCallState = {
      toolCallId: "t1",
      toolCall: {
        id: "t1",
        type: "function",
        function: { name: "run_terminal_command", arguments: "{}" },
      },
      status: "generated",
      parsedArgs: {},
    };
    let state: SessionState = {
      ...start(),
      history: [
        {
          message: { id: "a", role: "assistant" as const, content: "" },
          contextItems: [],
          toolCallStates: [call],
        },
      ],
    };
    state = reducer(state, actions.setToolCallCalling({ toolCallId: "t1" }));
    const started = Date.now();
    vi.advanceTimersByTime(4_200);
    state = reducer(state, actions.acceptToolCall({ toolCallId: "t1" }));
    const timed = state.history[0].toolCallStates![0];
    expect(timed.startedAt).toBe(started);
    expect(timed.endedAt! - timed.startedAt!).toBe(4_200);
    vi.useRealTimers();
  });
});
