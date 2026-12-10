import { createAsyncThunk } from "@reduxjs/toolkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import { streamResponseAfterToolCall } from "./streamResponseAfterToolCall";

vi.mock("../util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

let requests = 0;
vi.mock("./streamNormalInput", () => ({
  streamNormalInput: createAsyncThunk("chat/streamNormalInput", async () => {
    requests++;
  }),
}));

afterEach(() => {
  requests = 0;
});

function storeWithFinishedCall() {
  const toolCall = {
    id: "edit1",
    type: "function" as const,
    function: { name: "edit_existing_file", arguments: "{}" },
  };
  const state = getEmptyRootState();
  state.session.history = [
    {
      message: { id: "u0", role: "user", content: "Edit the file." },
      contextItems: [],
    },
    {
      message: {
        id: "a0",
        role: "assistant",
        content: "",
        toolCalls: [toolCall],
      },
      contextItems: [],
      toolCallStates: [
        {
          toolCallId: "edit1",
          toolCall,
          status: "errored",
          parsedArgs: {},
          output: [
            {
              name: "Apply Error",
              description: "",
              content: "the apply step failed",
            },
          ],
        },
      ],
    },
  ] as any;
  return createMockStore(state);
}

const toolResults = (store: ReturnType<typeof createMockStore>) =>
  store
    .getState()
    .session.history.filter((item) => item.message.role === "tool").length;

describe("answering one tool call", () => {
  // A failed apply is reported twice: by the apply thunk and by the editor.
  // Two answers meant two agent loops writing into the same replies.
  it("writes one result and sends one request when reported twice at once", async () => {
    const store = storeWithFinishedCall();
    await Promise.all([
      store.dispatch(
        streamResponseAfterToolCall({ toolCallId: "edit1" }) as any,
      ),
      store.dispatch(
        streamResponseAfterToolCall({ toolCallId: "edit1" }) as any,
      ),
    ]);
    expect(toolResults(store)).toBe(1);
    expect(requests).toBe(1);
  });

  it("does nothing when the call already has its result", async () => {
    const store = storeWithFinishedCall();
    await store.dispatch(
      streamResponseAfterToolCall({ toolCallId: "edit1" }) as any,
    );
    await store.dispatch(
      streamResponseAfterToolCall({ toolCallId: "edit1" }) as any,
    );
    expect(toolResults(store)).toBe(1);
    expect(requests).toBe(1);
  });
});
