import { JSONContent } from "@tiptap/core";
import type { ChatMessage, PromptLog, RetryNotice } from "core";
import { describe, expect, it, vi } from "vitest";
import {
  describeActivity,
  selectActivityInput,
} from "../../util/streamActivity";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { streamResponseThunk } from "./streamResponse";

vi.mock("../util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));
vi.mock(
  "../../components/mainInput/TipTapEditor/utils/resolveEditorContent",
  () => ({
    resolveEditorContent: vi.fn(async () => ({
      selectedContextItems: [],
      selectedCode: [],
      content: "Hello",
      legacyCommandWithInput: undefined,
    })),
  }),
);

const editorState: JSONContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
};

function stateWithClaude(): RootState {
  const state = getEmptyRootState();
  return {
    ...state,
    config: {
      ...state.config,
      config: {
        ...state.config.config,
        selectedModelByRole: {
          ...state.config.config.selectedModelByRole,
          chat: {
            title: "Claude 3.5 Sonnet",
            model: "claude-3-5-sonnet-20241022",
            provider: "anthropic",
            underlyingProviderName: "anthropic",
            completionOptions: { promptCaching: false },
          },
        },
      },
    },
  };
}

const notice: RetryNotice = {
  attempt: 2,
  of: 5,
  waitMs: 8_000,
  reason: "rate limited",
};

/** What core streams for a request refused once with 429, then answered. */
async function* afterOne429(): AsyncGenerator<ChatMessage[], PromptLog> {
  yield [{ role: "assistant", content: "", retryNotice: notice }];
  yield [{ role: "assistant", content: "", retryNotice: "end" }];
  yield [{ role: "assistant", content: "Hi there" }];
  return {
    prompt: "Hello",
    completion: "Hi there",
    modelProvider: "anthropic",
    modelTitle: "Claude 3.5 Sonnet",
  };
}

async function* plainReply(): AsyncGenerator<ChatMessage[], PromptLog> {
  yield [{ role: "assistant", content: "Again" }];
  return {
    prompt: "Hello",
    completion: "Again",
    modelProvider: "anthropic",
    modelTitle: "Claude 3.5 Sonnet",
  };
}

describe("a retry notice in the GUI (429 path, faked stream)", () => {
  it("shows a countdown while core waits, clears it when the next try streams, and never puts it in the history or the next request", async () => {
    const state = stateWithClaude();
    state.session.history = [];
    const store = createMockStore(state);
    const messenger = store.mockIdeMessenger;
    messenger.responses["llm/compileChat"] = {
      compiledChatMessages: [{ role: "user", content: "Hello" }],
      didPrune: false,
      contextPercentage: 0.1,
    };
    const request = vi.spyOn(messenger, "request");
    messenger.llmStreamChat = vi
      .fn()
      .mockReturnValueOnce(afterOne429())
      .mockReturnValueOnce(plainReply());

    // The line as it reads while the notice is in the store
    const lines: string[] = [];
    const unsubscribe = store.subscribe(() => {
      const s = store.getState() as any;
      if (s.session.retryNotice) {
        lines.push(
          describeActivity(
            selectActivityInput(s),
            s.session.retryNotice.deadline - 7_400,
          ).text,
        );
      }
    });

    await store.dispatch(
      streamResponseThunk({ editorState, modifiers: {} as any }) as any,
    );

    const types = store.getActions().map((a: any) => a.type);
    const set = store
      .getActions()
      .filter((a: any) => a.type === "session/setRetryNotice");
    expect(set.map((a: any) => a.payload)).toEqual([notice, undefined]);
    expect(types.indexOf("session/setRetryNotice")).toBeLessThan(
      types.indexOf("session/streamUpdate"),
    );
    expect(lines[0]).toBe("Rate limited: retrying in 8 s (attempt 2 of 5)");

    const after = store.getState() as any;
    expect(after.session.retryNotice).toBeUndefined();
    expect(after.session.history.at(-1).message.content).toBe("Hi there");
    expect(JSON.stringify(after.session.history)).not.toContain("retryNotice");

    // The next turn's request is built from the history: nothing of it there
    await store.dispatch(
      streamResponseThunk({ editorState, modifiers: {} as any }) as any,
    );
    unsubscribe();
    const compiled = request.mock.calls.filter(
      ([type]) => type === "llm/compileChat",
    );
    expect(compiled.length).toBe(2);
    expect(JSON.stringify(compiled[1][1])).toContain("Hi there");
    expect(JSON.stringify(compiled[1][1])).not.toContain("retryNotice");
    const streamed = (messenger.llmStreamChat as any).mock.calls;
    expect(JSON.stringify(streamed[1][0])).not.toContain("retryNotice");
  });
});
