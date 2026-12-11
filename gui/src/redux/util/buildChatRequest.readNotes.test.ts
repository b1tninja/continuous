import type {
  ChatHistoryItem,
  ModelDescription,
  ToolCallState,
  ToolResultChatMessage,
} from "core";
import { readFileTool } from "core/tools/definitions/readFile";
import { READ_HELD_TAG } from "core/tools/readDedup";
import { READ_NOTE_METADATA_KEY } from "core/tools/readDedupWindow";
import { describe, expect, it } from "vitest";
import { getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { buildChatRequest } from "./buildChatRequest";

/* A read note (core/tools/readDedup.ts) is never sent without its copy. */

const model: ModelDescription = {
  title: "Claude",
  model: "claude-sonnet-4-6",
  provider: "anthropic",
  underlyingProviderName: "anthropic",
};
const FILE = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");
const NOTE = `${READ_HELD_TAG} src/a.ts is identical to your read_file result (the previous tool result), which holds all 40 lines.`;

function read(id: string, content: string, copyOf?: string): ChatHistoryItem {
  const state: ToolCallState = {
    toolCallId: id,
    toolCall: {
      id,
      type: "function",
      function: { name: "read_file", arguments: '{"filepath":"src/a.ts"}' },
    },
    status: "done",
    parsedArgs: { filepath: "src/a.ts" },
    output: [
      {
        name: "a.ts",
        description: "src/a.ts",
        content,
        uri: { type: "file", value: "file:///w/src/a.ts" },
        ...(copyOf && {
          readDedup: {
            copyOf,
            copySource: "read" as const,
            full: FILE,
            startLine: 1,
            whole: true,
            path: "src/a.ts",
            tool: "read_file",
          },
        }),
      },
    ],
  };
  return {
    message: {
      id: `a-${id}`,
      role: "assistant",
      content: "",
      toolCalls: [state.toolCall],
    },
    contextItems: [],
    toolCallStates: [state],
  } as ChatHistoryItem;
}

function stateWith(history: ChatHistoryItem[]): RootState {
  const state = getEmptyRootState();
  return {
    ...state,
    config: {
      ...state.config,
      config: {
        ...state.config.config,
        tools: [readFileTool],
        selectedModelByRole: {
          ...state.config.config.selectedModelByRole,
          chat: model,
        },
      },
    },
    session: { ...state.session, mode: "agent", history: history as any },
  };
}

const user = (content: string, summary?: string) =>
  ({
    message: { id: `u-${content}`, role: "user", content },
    contextItems: [],
    ...(summary && { conversationSummary: summary }),
  }) as ChatHistoryItem;

const toolMessages = (state: RootState) =>
  buildChatRequest(state).messages.filter(
    (m): m is ToolResultChatMessage => m.role === "tool",
  );

describe("a read note in a request", () => {
  it("is sent as itself, naming its copy, while the copy is sent", () => {
    const tools = toolMessages(
      stateWith([user("go"), read("r1", FILE), read("r2", NOTE, "r1")]),
    );
    expect(tools[1].content).toBe(NOTE);
    expect(tools[1].metadata?.[READ_NOTE_METADATA_KEY]).toMatchObject({
      copyOf: "r1",
    });
  });

  it("is sent as the full text when a summary took the copy", () => {
    const tools = toolMessages(
      stateWith([
        user("go"),
        read("r1", FILE),
        user("summary", "what happened"),
        read("r2", NOTE, "r1"),
      ]),
    );
    expect(tools).toHaveLength(1);
    expect(tools[0].content).toBe(FILE);
    expect(tools[0].metadata?.[READ_NOTE_METADATA_KEY]).toBeUndefined();
  });
});
