import { describe, expect, it, vi } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import { RootState } from "../store";
import { callToolById } from "./callToolById";

// An edit's result is written when the editor reports the apply
vi.mock("../../util/clientTools/callClientTool", () => ({
  callClientTool: vi.fn(async () => ({
    output: [{ name: "Edit", description: "", content: "ok" }],
    respondImmediately: false,
  })),
}));

function storeWithEditCall(streamActivity?: { sentAt: number }) {
  const state = getEmptyRootState();
  state.config.config.selectedModelByRole.chat = {
    title: "Test model",
    model: "test-model",
    provider: "anthropic",
    underlyingProviderName: "anthropic",
  };
  state.session.isStreaming = true;
  state.session.streamActivity = streamActivity as any;
  state.session.history = [
    { message: { id: "u1", role: "user", content: "edit" }, contextItems: [] },
    {
      message: { id: "a1", role: "assistant", content: "" },
      contextItems: [],
      toolCallStates: [
        {
          toolCallId: "edit-1",
          toolCall: {
            id: "edit-1",
            type: "function",
            function: { name: "multi_edit", arguments: "{}" },
          },
          parsedArgs: {},
          status: "generated",
        },
      ],
    },
  ] as any;
  return createMockStore(state);
}

describe("callToolById for an edit, whose result comes with the apply", () => {
  it("ends the turn's streaming when no other request has started", async () => {
    const store = storeWithEditCall({ sentAt: 100 });
    await store.dispatch(callToolById({ toolCallId: "edit-1" }) as any);
    expect((store.getState() as RootState).session.isStreaming).toBe(false);
  });

  // Seen live: three edits ran, and the next request had begun when the last
  // one's call returned. It set streaming off, the reply was cut mid-call,
  // and the fourth call stayed "generating" with 2 characters of arguments.
  it("leaves streaming on when the next request began while the edit ran", async () => {
    const store = storeWithEditCall({ sentAt: 100 });
    const { callClientTool } = await import(
      "../../util/clientTools/callClientTool"
    );
    vi.mocked(callClientTool).mockImplementationOnce(async () => {
      // The next request starts while the edit is being applied
      store.dispatch({
        type: "session/noteStreamSent",
        payload: { sentAt: 200 },
      });
      return {
        output: [{ name: "Edit", description: "", content: "ok" }],
        respondImmediately: false,
      } as any;
    });
    await store.dispatch(callToolById({ toolCallId: "edit-1" }) as any);
    expect((store.getState() as RootState).session.isStreaming).toBe(true);
  });
});
