import type { ChatHistoryItem, MessageModes, Tool } from "core";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "core/tools/builtIn";
import { describe, expect, it } from "vitest";
import { getEmptyRootState } from "../../util/test/mockStore";
import { RootState } from "../store";
import { selectActiveTools } from "./selectActiveTools";

function tool(name: string) {
  return {
    type: "function",
    displayTitle: name,
    readonly: true,
    group: BUILT_IN_GROUP_NAME,
    function: { name, description: name },
    defaultToolPolicy: "allowedWithoutPermission",
  } as Tool;
}

const tools = [
  tool(BuiltInToolNames.ReadFile),
  tool(BuiltInToolNames.SearchHistory),
  tool(BuiltInToolNames.Recall),
];

const item = (summary?: string): ChatHistoryItem => ({
  message: { role: "user", content: "hello" },
  contextItems: [],
  ...(summary && { conversationSummary: summary }),
});

function names(
  history: ChatHistoryItem[],
  historyAgeing = false,
  mode: MessageModes = "agent",
): string[] {
  const state = getEmptyRootState();
  const root: RootState = {
    ...state,
    session: { ...state.session, mode, history: history as any },
    config: {
      ...state.config,
      config: {
        ...state.config.config,
        tools,
        ...(historyAgeing && { historyAgeing }),
      },
    },
  };
  return selectActiveTools(root).map((t) => t.function.name);
}

describe("selectActiveTools: the history tools", () => {
  it("are not offered while the conversation still holds everything", () => {
    expect(names([item(), item()])).toEqual([BuiltInToolNames.ReadFile]);
  });

  it("are offered once a compaction has replaced part of the conversation", () => {
    const offered = names([item(), item("summary"), item()]);
    expect(offered).toContain(BuiltInToolNames.SearchHistory);
    expect(offered).toContain(BuiltInToolNames.Recall);
  });

  it("are offered from the start when history ageing is on", () => {
    expect(names([item()], true)).toContain(BuiltInToolNames.Recall);
  });

  it("are read-only, so Plan mode keeps them", () => {
    expect(names([item("summary")], false, "plan")).toContain(
      BuiltInToolNames.SearchHistory,
    );
  });
});
