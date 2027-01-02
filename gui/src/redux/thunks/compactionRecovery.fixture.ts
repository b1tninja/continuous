import type { ModelDescription } from "core";
import { vi } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import { restoreHistoryBeforeEdit } from "../slices/sessionSlice";
import type { AppThunkDispatch, RootState } from "../store";
import {
  compactAtToolRound,
  toolRoundCompactionNeed,
} from "./compactAtToolRound";

/** Test fixtures for compaction between tool rounds. */

export const localModel: ModelDescription = {
  title: "Qwen on a local server",
  model: "qwen3-coder",
  provider: "openai",
  underlyingProviderName: "openai",
  apiBase: "http://127.0.0.1:8086/v1",
  contextLength: 100_000,
};

export const cloudModel: ModelDescription = {
  title: "Cloud",
  model: "gpt-5",
  provider: "openai",
  underlyingProviderName: "openai",
  apiBase: "https://api.example.com/v1",
  contextLength: 100_000,
};

/** About `tokens` tokens of text. */
export function filler(seed: string, tokens: number, model = localModel) {
  return model.apiBase?.includes("127.0.0.1")
    ? `${seed} ${"x".repeat(tokens * 4)}`
    : `${seed} ${"word ".repeat(tokens)}`;
}

/** One tool round: a call and its result. */
export function toolRound(r: number | string, text: string, open = false) {
  const id = `c${r}`;
  const call = {
    id,
    type: "function" as const,
    function: { name: "read_file", arguments: "{}" },
  };
  const items: any[] = [
    {
      message: {
        id: `a${r}`,
        role: "assistant",
        content: "",
        toolCalls: [call],
      },
      contextItems: [],
      toolCallStates: [
        {
          toolCallId: id,
          toolCall: call,
          status: "done",
          parsedArgs: {},
          output: [{ name: "file", description: "file", content: text }],
        },
      ],
    },
  ];
  if (!open) {
    items.push({
      message: { id: `t${r}`, role: "tool", content: text, toolCallId: id },
      contextItems: [],
    });
  }
  return items;
}

/** One request, then `rounds` tool rounds of about 4k tokens each. */
export function loopState(
  rounds: number,
  model: ModelDescription = localModel,
  { open = false, id = "s1" } = {},
): RootState {
  const state = getEmptyRootState();
  state.session.id = id;
  state.session.mode = "agent";
  const history: any[] = [
    {
      message: { id: "u0", role: "user", content: "Fix the failing tests." },
      contextItems: [],
    },
  ];
  for (let r = 0; r < rounds; r++) {
    history.push(
      ...toolRound(r, filler(`${r}`, 4000, model), open && r === rounds - 1),
    );
  }
  state.session.history = history;
  state.config.config = {
    ...state.config.config,
    selectedModelByRole: {
      ...state.config.config.selectedModelByRole,
      chat: model,
    },
  };
  return state;
}

/** The provider's count of the last request. */
export function withReportedTokens(
  state: RootState,
  tokens: number,
  model: ModelDescription = localModel,
): RootState {
  state.session.usage = {
    lastRequest: {
      provider: model.provider,
      model: model.model,
      inputTokens: Math.floor(tokens),
      outputTokens: 0,
    },
  } as any;
  return state;
}

export function deferred<T = unknown>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

export function setupLoop(state: RootState) {
  const messenger = new MockIdeMessenger();
  const store = createMockStore(state, messenger);
  const posts: [string, unknown, string | undefined][] = [];
  vi.spyOn(messenger, "post").mockImplementation(((
    type: string,
    data: unknown,
    id?: string,
  ) => {
    posts.push([type, data, id]);
  }) as any);
  const calls: any[] = [];
  let answer = async (_data: any): Promise<unknown> => ({
    summary: "The loop read the tests.",
  });
  messenger.responseHandlers["conversation/summarize"] = (async (data: any) => {
    calls.push(data);
    return answer(data);
  }) as any;
  messenger.responseHandlers["history/save"] = (async () => undefined) as any;
  const getState = () => store.getState() as RootState;
  const dispatch = store.dispatch as AppThunkDispatch;
  const extra = { ideMessenger: messenger } as any;
  return {
    store,
    messenger,
    getState,
    dispatch,
    extra,
    posts,
    calls,
    answerWith(fn: (data: any) => Promise<unknown>) {
      answer = fn;
    },
    append(...items: any[]) {
      dispatch(
        restoreHistoryBeforeEdit([...getState().session.history, ...items]),
      );
    },
    summaryAt(index: number) {
      return getState().session.history[index]?.conversationSummary;
    },
    run(signal?: AbortSignal) {
      const need = toolRoundCompactionNeed(getState());
      if (!need) throw new Error("no compaction is due");
      return compactAtToolRound({ need, dispatch, getState, extra, signal });
    },
  };
}
