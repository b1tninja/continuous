import type {
  ChatHistoryItem,
  ChatMessage,
  ModelDescription,
  RuleWithSource,
  Session,
  SessionDelta,
  ToolCallState,
} from "core";
import { readFileTool } from "core/tools/definitions/readFile";
import { unloadedMatcher } from "core/util/unloadedFind";
import { openFromCheckpoint } from "core/util/unloadedHistoryOpen";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { updateConfig } from "../slices/configSlice";
import { setupStore } from "../store";
import { loadSession } from "./session";

export const model: ModelDescription = {
  title: "Claude",
  model: "claude-sonnet-4-6",
  provider: "anthropic",
  underlyingProviderName: "anthropic",
  contextLength: 200_000,
};

export const ask = (id: string, text: string): ChatHistoryItem =>
  ({
    message: { id, role: "user", content: text },
    contextItems: [],
    editorState: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
  }) as ChatHistoryItem;

export const say = (id: string, text: string): ChatHistoryItem =>
  ({
    message: { id, role: "assistant", content: text },
    contextItems: [],
  }) as ChatHistoryItem;

export function readRound(
  id: string,
  file: string,
  output = `contents of ${file}\n${"line\n".repeat(100)}`,
  extra: Partial<ToolCallState> = {},
): ChatHistoryItem[] {
  const toolCall = {
    id,
    type: "function" as const,
    function: {
      name: "read_file",
      arguments: JSON.stringify({ filepath: file }),
    },
  };
  return [
    {
      message: {
        id: `a-${id}`,
        role: "assistant",
        content: "",
        toolCalls: [toolCall],
      },
      contextItems: [],
      toolCallStates: [
        {
          toolCallId: id,
          toolCall,
          status: "done",
          parsedArgs: { filepath: file },
          output: [
            {
              name: file,
              description: file,
              content: output,
              uri: { type: "file", value: `file:///w/${file}` },
            },
          ],
          ...extra,
        },
      ],
    } as ChatHistoryItem,
    {
      message: { id: `t-${id}`, role: "tool", content: output, toolCallId: id },
      contextItems: [],
    } as ChatHistoryItem,
  ];
}

/** `turns` plain question and answer pairs, with a summary at `at`. */
export function plainHistory(turns = 10, at = 15): ChatHistoryItem[] {
  const history: ChatHistoryItem[] = [];
  for (let i = 0; i < turns; i++) {
    history.push(ask(`u${i}`, `question ${i}`), say(`a${i}`, `answer ${i}.`));
  }
  history[at] = { ...history[at], conversationSummary: "The summary." };
  return history;
}

/** Turns with tool rounds, compacted at the end of turn `compactAt`. */
export function agentHistory(turns = 8, compactAt = 5): ChatHistoryItem[] {
  const history: ChatHistoryItem[] = [];
  for (let i = 0; i < turns; i++) {
    history.push(
      ask(
        `u${i}`,
        i === 0 ? "Fix the parser. Do not touch vendor." : `step ${i}`,
      ),
      ...readRound(`c${i}`, i === 2 ? "web/app.css" : `src/f${i}.ts`),
      ...readRound(`d${i}`, `docs/d${i}.md`, "```py tools/gen.py\nx = 1\n```"),
      say(`a${i}`, `done ${i}.`),
    );
    if (i === compactAt) {
      const last = history.length - 1;
      history[last] = {
        ...history[last],
        conversationSummary: "The summary.",
        conversationSummaryHistoryLength: last + 1,
      };
    }
  }
  return history;
}

export function inPart(history: ChatHistoryItem[], sessionId = "s1") {
  return openFromCheckpoint(structuredClone(history), {
    sessionId,
    minPrefix: 1,
    keyOf: (i) => `k${i}`,
  });
}

export const texts = (history: readonly ChatHistoryItem[]) =>
  history.map((item) => item.message.content);

/** A fake core holding one session, answering as core does. */
export function fakeCore(
  history: ChatHistoryItem[],
  options: { rules?: RuleWithSource[]; whole?: boolean; rev?: string } = {},
) {
  const messenger = new MockIdeMessenger();
  const disk: Session = {
    sessionId: "s1",
    title: "Long chat",
    workspaceDirectory: "",
    history,
    mode: "agent",
  };
  const core = {
    disk,
    calls: [] as string[],
    ranges: [] as { from: number; to: number }[],
    saves: [] as Session[],
    deltas: [] as SessionDelta[],
    requests: [] as ChatMessage[][],
    toasts: [] as string[],
    failRange: false,
    finds: [] as string[],
    failFind: false,
    /** A core that does not know `find` and answers with the items. */
    noFind: false,
    holdFind: undefined as Promise<void> | undefined,
    hold: undefined as Promise<void> | undefined,
    holdOpen: undefined as Promise<void> | undefined,
  };
  const h = messenger.responseHandlers;
  h["history/load"] = async ({ id }) => {
    core.calls.push("load");
    return { ...structuredClone(disk), sessionId: id };
  };
  h["history/loadOpen"] = async ({ id }) => {
    core.calls.push("loadOpen");
    await core.holdOpen;
    const opened = options.whole
      ? { history: structuredClone(disk.history), from: 0 }
      : inPart(disk.history, id);
    return {
      session: { ...disk, sessionId: id, history: opened.history },
      rev: options.rev ?? "r1",
      from: opened.from,
    };
  };
  h["history/loadRange"] = async ({ id, from, to, expect, find }) => {
    if (find && !core.noFind) {
      core.calls.push("find");
      core.finds.push(find.query);
      await core.holdFind;
      if (core.failFind) throw new Error("The disk is gone.");
      const holds = unloadedMatcher(find);
      return {
        sessionId: id,
        from,
        to,
        length: to,
        checkpoints: [],
        items: [],
        found: {
          query: find.query,
          matches: (expect ?? []).flatMap((handle, i) =>
            handle && holds(disk.history[handle.index].message.content)
              ? [from + i]
              : [],
          ),
        },
      };
    }
    core.calls.push("loadRange");
    core.ranges.push({ from, to });
    await core.hold;
    if (core.failRange) throw new Error("The disk is gone.");
    return {
      sessionId: id,
      from,
      to,
      length: disk.history.length,
      checkpoints: [],
      items: (expect ?? []).map((handle) =>
        handle
          ? structuredClone(disk.history[handle.index])
          : ({
              message: { role: "system", content: "" },
              contextItems: [],
              historyUnloaded: true,
            } as ChatHistoryItem),
      ),
    };
  };
  h["history/save"] = async (s) => {
    core.calls.push("save");
    core.saves.push(structuredClone(s));
    return undefined;
  };
  h["history/saveDelta"] = async (d) => {
    core.deltas.push(structuredClone(d));
    return { rev: null, needFull: true };
  };
  h["history/deleteCompaction"] = async () => {
    core.calls.push("deleteCompaction");
  };
  h["llm/compileChat"] = async (data) => {
    core.requests.push(data.messages);
    return {
      compiledChatMessages: data.messages,
      didPrune: false,
      contextPercentage: 0.1,
    };
  };
  messenger.llmStreamChat = async function* () {
    yield [{ role: "assistant", content: "Fine." }];
    return undefined;
  } as typeof messenger.llmStreamChat;
  const post = messenger.post.bind(messenger);
  messenger.post = ((type: string, data: any, id?: string) => {
    if (type === "showToast") core.toasts.push(data[1]);
    return post(type as any, data, id);
  }) as typeof messenger.post;

  const store = setupStore({ ideMessenger: messenger });
  const configure = () => {
    const config = store.getState().config.config;
    store.dispatch(
      updateConfig({
        ...config,
        tools: [readFileTool],
        rules: options.rules ?? [],
        modelsByRole: { ...config.modelsByRole, chat: [model] },
        selectedModelByRole: { ...config.selectedModelByRole, chat: model },
      }),
    );
  };
  configure();
  const open = (sessionId = "s1") =>
    store.dispatch(loadSession({ sessionId, saveCurrentSession: false }));
  const shown = () => store.getState().session.history;
  return { core, messenger, store, open, shown, configure };
}

export function gate() {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  return { held, release };
}
