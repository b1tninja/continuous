import { describe, expect, it, vi } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import { RootState } from "../store";
import { cancelToolCall } from "../slices/sessionSlice";
import { callToolById } from "./callToolById";

function storeWithCall() {
  const state = getEmptyRootState();
  state.config.config.selectedModelByRole.chat = {
    title: "Test model",
    model: "test-model",
    provider: "anthropic",
    underlyingProviderName: "anthropic",
  };
  state.session.isStreaming = true;
  state.session.history = [
    {
      message: { id: "u1", role: "user", content: "search" },
      contextItems: [],
    },
    {
      message: { id: "a1", role: "assistant", content: "" },
      contextItems: [],
      toolCallStates: [
        {
          toolCallId: "g1",
          toolCall: {
            id: "g1",
            type: "function",
            function: { name: "grep_search", arguments: '{"query":"x"}' },
          },
          parsedArgs: { query: "x" },
          status: "generated",
        },
      ],
    },
  ] as never;
  return createMockStore(state);
}

const call = (store: { getState: () => unknown }) =>
  (store.getState() as RootState).session.history[1].toolCallStates![0];

describe("a call the person ended while it ran", () => {
  // Stop marks the call cancelled and asks core to end it. What comes back
  // afterwards, the tool's own late result or the abort, is not the call's
  // result and must not turn into an error dialog or a second request.
  it("ignores a late result", async () => {
    const store = storeWithCall();
    vi.spyOn(store.mockIdeMessenger, "request").mockImplementation(async () => {
      store.dispatch(cancelToolCall({ toolCallId: "g1" }));
      return {
        status: "success",
        done: true,
        content: {
          contextItems: [
            { name: "Search results", description: "", content: "late" },
          ],
        },
      } as never;
    });
    await store.dispatch(callToolById({ toolCallId: "g1" }) as never);
    expect(call(store).status).toBe("canceled");
    expect(call(store).output ?? []).toEqual([]);
  });

  it("ignores the abort the tool answers with", async () => {
    const store = storeWithCall();
    vi.spyOn(store.mockIdeMessenger, "request").mockImplementation(async () => {
      store.dispatch(cancelToolCall({ toolCallId: "g1" }));
      return { status: "error", error: "aborted" } as never;
    });
    await expect(
      store.dispatch(callToolById({ toolCallId: "g1" }) as never),
    ).resolves.toBeDefined();
    expect(call(store).status).toBe("canceled");
    expect(call(store).output ?? []).toEqual([]);
  });

  it("still reports an error of a call that was not ended", async () => {
    const store = storeWithCall();
    vi.spyOn(store.mockIdeMessenger, "request").mockImplementation(
      async () => ({ status: "error", error: "boom" }) as never,
    );
    const result = await store.dispatch(
      callToolById({ toolCallId: "g1" }) as never,
    );
    expect((result as { error?: unknown }).error).toBeDefined();
  });
});
