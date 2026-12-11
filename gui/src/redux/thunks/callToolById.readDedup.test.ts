import { ChatHistoryItem, ToolCallState } from "core";
import { BuiltInToolNames } from "core/tools/builtIn";
import { READ_HELD_TAG } from "core/tools/readDedup";
import { describe, expect, it } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import { RootState } from "../store";
import { callToolById } from "./callToolById";

const URI = "file:///w/src/a.ts";
const FILE = Array.from({ length: 40 }, (_, i) => `line ${i + 1} of a.ts`).join(
  "\n",
);

function readCall(
  id: string,
  status: ToolCallState["status"],
  content?: string,
): ToolCallState {
  return {
    toolCallId: id,
    toolCall: {
      id,
      type: "function",
      function: {
        name: BuiltInToolNames.ReadFile,
        arguments: '{"filepath":"src/a.ts"}',
      },
    },
    status,
    parsedArgs: { filepath: "src/a.ts" },
    ...(content !== undefined && {
      output: [
        {
          name: "a.ts",
          description: "src/a.ts",
          content,
          uri: { type: "file", value: URI },
        },
      ],
    }),
  };
}

const assistant = (id: string, ...states: ToolCallState[]) =>
  ({
    message: { id, role: "assistant", content: "" },
    contextItems: [],
    toolCallStates: states,
  }) as ChatHistoryItem;

async function readAgain(
  earlier: ChatHistoryItem[],
  ui: { dedupFileReads?: boolean } = {},
  loopFrom?: number,
) {
  const state = getEmptyRootState();
  state.config.config.selectedModelByRole.chat = {
    title: "Test model",
    model: "test-model",
    provider: "anthropic",
    underlyingProviderName: "anthropic",
  };
  state.config.config.ui = { ...state.config.config.ui, ...ui };
  state.session.isStreaming = true;
  state.session.history = [
    { message: { id: "u1", role: "user", content: "Read" }, contextItems: [] },
    ...earlier,
    assistant("a2", readCall("read-2", "generated")),
  ] as RootState["session"]["history"];
  if (loopFrom !== undefined) {
    // A Loop run with a fresh context (the default) sends its own turns only
    state.session.loop = {
      status: "running",
      current: { kind: "item", historyIndex: loopFrom },
    } as any;
  }
  // Stop: the result is recorded and no request follows it
  state.session.streamAborter.abort();
  const store = createMockStore(state);
  store.mockIdeMessenger.responses["tools/call"] = {
    contextItems: [
      {
        name: "a.ts",
        description: "src/a.ts",
        content: FILE,
        uri: { type: "file", value: URI },
      },
    ],
  };
  await store.dispatch(callToolById({ toolCallId: "read-2" }) as any);
  const history = (store.getState() as RootState).session.history;
  return history.at(-1)!.toolCallStates![0].output![0].content;
}

describe("a read of a file the chat already holds", () => {
  it("is stored as a note that points at the earlier copy", async () => {
    const content = await readAgain([
      assistant("a1", readCall("read-1", "done", FILE)),
    ]);
    expect(content.startsWith(READ_HELD_TAG)).toBe(true);
    expect(content).toContain("src/a.ts is identical to your read_file");
  });

  it("is full when the setting is off", async () => {
    const content = await readAgain(
      [assistant("a1", readCall("read-1", "done", FILE))],
      { dedupFileReads: false },
    );
    expect(content).toBe(FILE);
  });

  it("is full when the earlier copy was summarised", async () => {
    const summarised = {
      message: { id: "s", role: "user", content: "summary" },
      contextItems: [],
      conversationSummary: "the summary",
    } as ChatHistoryItem;
    const content = await readAgain([
      assistant("a1", readCall("read-1", "done", FILE)),
      summarised,
    ]);
    expect(content).toBe(FILE);
  });

  it("is full in a Loop run whose fresh context starts after the copy", async () => {
    // history: [user, a1(read-1), loop prompt, a2(read-2)]
    const prompt = {
      message: { id: "p", role: "user", content: "item prompt" },
      contextItems: [],
    } as ChatHistoryItem;
    const content = await readAgain(
      [assistant("a1", readCall("read-1", "done", FILE)), prompt],
      {},
      2,
    );
    expect(content).toBe(FILE);
  });

  it("is a note in a Loop run whose own turns hold the copy", async () => {
    const prompt = {
      message: { id: "p", role: "user", content: "item prompt" },
      contextItems: [],
    } as ChatHistoryItem;
    const content = await readAgain(
      [prompt, assistant("a1", readCall("read-1", "done", FILE))],
      {},
      1,
    );
    expect(content.startsWith(READ_HELD_TAG)).toBe(true);
  });
});
