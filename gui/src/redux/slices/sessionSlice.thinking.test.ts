import { describe, expect, it } from "vitest";
import { INITIAL_SESSION_STATE, sessionSlice } from "./sessionSlice";

type SessionState = typeof INITIAL_SESSION_STATE;
const { reducer, actions } = sessionSlice;

const start = (): SessionState => ({
  ...INITIAL_SESSION_STATE,
  history: [],
  streamAborter: new AbortController(),
});

describe("a reply whose <think> the chat template opened (issue #1072)", () => {
  it("shows the text before </think> as thinking, not as the answer", () => {
    let state: SessionState = {
      ...start(),
      history: [
        {
          message: { id: "u", role: "user" as const, content: "hi" },
          contextItems: [],
        },
        {
          message: { id: "a", role: "assistant" as const, content: "" },
          contextItems: [],
        },
      ],
    };
    for (const content of [
      "The user says hi.",
      " I should greet them.",
      "\n</think>\n\n",
      "Hello!",
    ]) {
      state = reducer(
        state,
        actions.streamUpdate([{ role: "assistant", content }]),
      );
    }
    const reply = state.history.at(-1)!;
    expect(reply.reasoning?.text).toBe(
      "The user says hi. I should greet them.",
    );
    expect(reply.reasoning?.active).toBe(false);
    expect(reply.message.content).toBe("Hello!");
  });
});
