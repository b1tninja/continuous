import type {
  ChatMessage,
  LoopBudget,
  LoopState,
  ModelDescription,
  PromptLog,
  SessionUsage,
} from "core";
import { addRequestUsage } from "core/llm/utils/sessionUsage";
import { serializeTool } from "core/tools";
import { BuiltInToolNames } from "core/tools/builtIn";
import {
  finishItemTool,
  holdQuestionTool,
  readFileTool,
  remindMeTool,
} from "core/tools/definitions";
import { createLoop, startItemRun, startParallelRun } from "core/util/loopMode";
import { renderChatMessage } from "core/util/messageContent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { registerLoopWorker } from "../../util/subagents/loopWorkers";
import { runLoopItemSubagent } from "../../util/subagents/runLoopItemSubagent";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { advanceLoop, setLoopBudgetThunk } from "./loop";
import {
  addLoopCapNote,
  selectLoopCapProblems,
  stopLoopBeforeRequest,
  stopWaveBeforeRequest,
} from "./loopCaps";
import { endRunAtTurnLimit } from "./loopHolds";
import { streamNormalInput } from "./streamNormalInput";
import { streamResponseAfterToolCall } from "./streamResponseAfterToolCall";

const SONNET: ModelDescription = {
  title: "Sonnet",
  model: "claude-sonnet-4-6",
  provider: "anthropic",
  underlyingProviderName: "anthropic",
  completionOptions: { promptCaching: false },
};
const LOCAL: ModelDescription = {
  title: "Llama",
  model: "llama3",
  provider: "ollama",
  underlyingProviderName: "ollama",
};
const PLAN = {
  items: [
    { id: "1", text: "Fix it", status: "pending" as const },
    { id: "2", text: "Ship it", status: "pending" as const },
  ],
  updatedAt: "2026-11-09T10:00:00Z",
};

/** `n` requests of `input` tokens each; a million costs $3 on Sonnet. */
function spent(n: number, input = 1000, model = SONNET): SessionUsage {
  let usage: SessionUsage | undefined;
  for (let i = 0; i < n; i++) {
    usage = addRequestUsage(usage, model.provider, model.model, {
      promptTokens: input,
      completionTokens: 0,
    });
  }
  return usage!;
}

function newLoop(budget: Partial<LoopBudget>): LoopState {
  return createLoop(PLAN, {
    now: new Date(),
    sessionTokens: 0,
    costMark: {},
    budget: { maxTokens: 0, maxWallMs: 0, ...budget },
  });
}

const inItem = (budget: Partial<LoopBudget>) =>
  startItemRun(newLoop(budget), "1", 0, new Date(), {
    sessionTokens: 0,
    costMark: {},
  });

function call(id: string, name: string, args: object) {
  return {
    id,
    type: "function" as const,
    function: { name, arguments: JSON.stringify(args) },
  };
}

const READ = { filepath: "a.ts" };

function history(withResult: boolean) {
  const toolCall = call("t1", BuiltInToolNames.ReadFile, READ);
  return [
    { message: { id: "u0", role: "user", content: "Go" }, contextItems: [] },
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
          toolCallId: "t1",
          toolCall,
          status: "done",
          parsedArgs: READ,
          output: [{ name: "a.ts", description: "", content: "ok" }],
        },
      ],
    },
    ...(withResult
      ? [
          {
            message: {
              id: "r0",
              role: "tool",
              content: "ok",
              toolCallId: "t1",
            },
            contextItems: [],
          },
        ]
      : []),
  ];
}

function setup(
  loop: LoopState,
  usage?: SessionUsage,
  options: { model?: ModelDescription; history?: unknown[] } = {},
) {
  const model = options.model ?? SONNET;
  const state = getEmptyRootState();
  state.session.id = "s-caps";
  state.session.mode = "agent";
  state.session.loop = loop;
  state.session.taskPlan = PLAN;
  state.session.usage = usage;
  state.session.history = (options.history ?? []) as any;
  state.config.config.modelsByRole.chat = [SONNET, LOCAL];
  state.config.config.selectedModelByRole.chat = model;
  state.config.config.tools = [
    readFileTool,
    finishItemTool,
    holdQuestionTool,
    remindMeTool,
  ].map(serializeTool) as any;
  state.ui.toolSettings = {
    [BuiltInToolNames.ReadFile]: "allowedWithoutPermission",
  };
  const messenger = new MockIdeMessenger();
  messenger.responseHandlers["llm/compileChat"] = async ({
    messages,
  }: any) => ({
    compiledChatMessages: messages,
    didPrune: false,
    contextPercentage: 0.1,
  });
  messenger.responses["tools/call"] = {
    contextItems: [{ name: "a.ts", description: "", content: "ok" }],
    errorMessage: undefined,
  } as any;
  const store = createMockStore(state, messenger);
  const requests: ChatMessage[][] = [];
  const turns: ChatMessage[][] = [];
  messenger.llmStreamChat = async function* (msg) {
    requests.push(msg.messages);
    const turn = turns.shift();
    if (!turn) throw new Error("no turn scripted");
    yield turn;
    return undefined as PromptLog | undefined;
  };
  const getState = () => store.getState() as RootState;
  return {
    store,
    messenger,
    requests,
    turns,
    getState,
    dispatch: store.dispatch as any,
    loop: () => getState().session.loop!,
  };
}

/** A reply that reads a file and reports `input` tokens. */
const readTurn = (n: number, input: number): ChatMessage[] => [
  {
    role: "assistant",
    content: "",
    toolCalls: [
      call(`c${n}`, BuiltInToolNames.ReadFile, { filepath: `f${n}.ts` }),
    ],
    usage: { promptTokens: input, completionTokens: 0 },
  },
];

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("the IDE's loop driver and the cost and request limits", () => {
  it("stops an item after the request that reaches the cost limit", async () => {
    const t = setup(newLoop({ maxCostUsd: 2.5 }));
    // $1.00, then $2.20 in all (past 80%), then $2.80 (past the limit)
    t.turns.push(
      readTurn(1, 333_334),
      readTurn(2, 400_000),
      readTurn(3, 200_000),
    );
    await t.dispatch(advanceLoop());
    expect(t.requests).toHaveLength(3);
    expect(t.loop().status).toBe("stopped");
    expect(t.loop().stopReason).toBe("cost");
    expect(t.loop().stopBudget).toMatchObject({ kind: "cost", max: 2.5 });
    // The request after the 80% mark carried the note
    const third = t.requests[2].map(renderChatMessage).join("\n");
    expect(third).toContain("of its cost budget ($2.20 of $2.50)");
  });

  it("stops an item after the request that reaches the request limit", async () => {
    const t = setup(newLoop({ maxTurns: 3 }));
    t.turns.push(readTurn(1, 10), readTurn(2, 10), readTurn(3, 10));
    await t.dispatch(advanceLoop());
    expect(t.requests).toHaveLength(3);
    expect(t.loop().stopReason).toBe("turns");
    expect(t.loop().stopBudget).toEqual({ kind: "turns", used: 3, max: 3 });
  });

  const finishTurn = (n: number, outcome = "done"): ChatMessage[] => [
    {
      role: "assistant",
      content: "",
      toolCalls: [
        call(`f${n}`, BuiltInToolNames.FinishItem, {
          outcome,
          summary: "fixed",
        }),
      ],
      usage: { promptTokens: 10, completionTokens: 0 },
    },
  ];

  /** Steps the loop as useLoopDriver does, until it stops. */
  async function drive(t: ReturnType<typeof setup>) {
    for (let i = 0; i < 4 && t.loop().status !== "stopped"; i++) {
      await t.dispatch(advanceLoop());
      await vi.waitFor(() =>
        expect(t.getState().session.isStreaming).toBe(false),
      );
    }
    expect(t.loop().status).toBe("stopped");
  }

  it("keeps the report made on the last allowed request", async () => {
    const t = setup(newLoop({ maxTurns: 2 }));
    t.turns.push(readTurn(1, 10), finishTurn(2));
    await drive(t);
    expect(t.requests).toHaveLength(2);
    expect(t.loop().stopReason).toBe("turns");
    expect(t.loop().items.map((i) => i.status)).toEqual(["done", "pending"]);
  });

  it("ends as done when that report finished the plan", async () => {
    const t = setup(newLoop({ maxTurns: 2 }));
    t.turns.push(finishTurn(1), finishTurn(2));
    await drive(t);
    expect(t.loop().stopReason).toBe("done");
  });

  it("sends nothing more when that report was refused", async () => {
    const t = setup(newLoop({ maxTurns: 1 }));
    t.turns.push(finishTurn(1, "perhaps"), readTurn(2, 10));
    await drive(t);
    expect(t.requests).toHaveLength(1);
    expect(t.loop().stopReason).toBe("turns");
  });

  it("does not start the next item past a limit", async () => {
    const t = setup(newLoop({ maxTurns: 10 }), spent(10));
    await t.dispatch(advanceLoop());
    expect(t.requests).toHaveLength(0);
    expect(t.loop().stopReason).toBe("turns");
  });

  it("sends no request when a limit was lowered while the tools ran", async () => {
    const t = setup(inItem({ maxTurns: 10 }), spent(12), {
      history: history(false),
    });
    await t.dispatch(streamResponseAfterToolCall({ toolCallId: "t1" }));
    expect(t.requests).toHaveLength(0);
    expect(t.loop().stopReason).toBe("turns");
    expect(t.getState().session.isStreaming).toBe(false);
  });

  it("checks before any request of the run, and keeps the history", async () => {
    const t = setup(inItem({ maxCostUsd: 2 }), spent(1, 1_000_000), {
      history: history(true),
    });
    await t.dispatch(streamNormalInput({}));
    expect(t.requests).toHaveLength(0);
    expect(t.loop().stopReason).toBe("cost");
    expect(t.getState().session.history).toHaveLength(3);
  });

  it("leaves a loop under its limits, or without them, alone", () => {
    const under = setup(inItem({ maxTurns: 10, maxCostUsd: 5 }), spent(9));
    expect(stopLoopBeforeRequest(under.dispatch, under.getState)).toBe(false);
    expect(endRunAtTurnLimit(under.dispatch, under.getState)).toBe(false);
    const none = setup(inItem({}), spent(50));
    expect(stopLoopBeforeRequest(none.dispatch, none.getState)).toBe(false);
    const idle = setup(newLoop({ maxTurns: 10 }), spent(50));
    expect(stopLoopBeforeRequest(idle.dispatch, idle.getState)).toBe(false);
  });

  it("stops a loop whose model has no price under a cost limit", () => {
    const t = setup(inItem({ maxCostUsd: 5 }), spent(1, 100, LOCAL));
    expect(endRunAtTurnLimit(t.dispatch, t.getState)).toBe(true);
    expect(t.loop().stopDetail).toContain("ollama/llama3 has no price");
  });
});

describe("the 80% note in a tool result", () => {
  it("is added once to the result the model reads", () => {
    const t = setup(inItem({ maxTurns: 10 }), spent(8), {
      history: history(true),
    });
    expect(addLoopCapNote(t.dispatch, t.getState, "t1")).toBe(true);
    expect(addLoopCapNote(t.dispatch, t.getState, "t1")).toBe(false);
    const result = renderChatMessage(t.getState().session.history[2].message);
    expect(result).toContain("ok");
    expect(result.match(/80% of its request budget/g)).toHaveLength(1);
  });
});

describe("a wave's workers and the limits", () => {
  const wave = (budget: Partial<LoopBudget>) =>
    startParallelRun(
      startParallelRun(newLoop(budget), "1", new Date()),
      "2",
      new Date(),
    );

  const worker = (t: ReturnType<typeof setup>) =>
    runLoopItemSubagent(
      { itemId: "1", prompt: "Fix it", worktree: "/tmp/w1", model: SONNET },
      { dispatch: t.dispatch, getState: t.getState, ideMessenger: t.messenger },
    );

  const noteTurn = (n: number): ChatMessage[] => [
    {
      role: "assistant",
      content: "",
      toolCalls: [
        call(`w${n}`, BuiltInToolNames.HoldQuestion, {
          question: `Q${n}?`,
          kind: "assumption",
          assumption: "yes",
        }),
      ],
      usage: { promptTokens: 100, completionTokens: 0 },
    },
  ];

  it("ends the wave before the next request past a limit", async () => {
    const t = setup(wave({ maxTurns: 2 }));
    const sibling = new AbortController();
    const done = registerLoopWorker("s-caps", "2", sibling);
    t.turns.push(noteTurn(1), noteTurn(2), noteTurn(3));
    const result = await worker(t);
    done();
    expect(t.requests).toHaveLength(2);
    expect(result.status).toBe("cancelled");
    expect(sibling.signal.aborted).toBe(true);
    expect(t.loop().stopReason).toBe("turns");
    expect(t.loop().items[0].status).toBe("pending");
  });

  it("keeps the report of a worker that finished on its last request", async () => {
    const t = setup(wave({ maxTurns: 1 }));
    t.turns.push([
      {
        role: "assistant",
        content: "",
        toolCalls: [
          call("w1", BuiltInToolNames.FinishItem, {
            outcome: "done",
            summary: "fixed",
          }),
        ],
        usage: { promptTokens: 100, completionTokens: 0 },
      },
    ]);
    const result = await worker(t);
    expect(result.report?.outcome).toBe("done");
    expect(t.loop().status).toBe("running");
  });

  it("tells each worker once that a limit is near", async () => {
    const t = setup(wave({ maxTurns: 10 }), spent(7));
    t.turns.push(noteTurn(1), noteTurn(2), noteTurn(3));
    await worker(t);
    const last = t.requests[2].map(renderChatMessage).join("\n");
    expect(last.match(/80% of its request budget/g)).toHaveLength(1);
    expect(t.loop().capWarned).toBeUndefined();
  });

  it("does not act on another session's loop", () => {
    const t = setup(wave({ maxTurns: 10 }), spent(10));
    expect(stopWaveBeforeRequest(t.dispatch, t.getState, "other", "1")).toBe(
      false,
    );
    expect(t.loop().status).toBe("running");
  });
});

describe("setting the limits", () => {
  it("refuses a cost limit on an unpriced model and takes a request limit", async () => {
    const t = setup(newLoop({}), undefined, { model: LOCAL });
    const refused = await t
      .dispatch(setLoopBudgetThunk({ maxCostUsd: 5 }))
      .unwrap();
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("Llama has no price here");
    expect(t.loop().budget.maxCostUsd).toBeUndefined();
    const taken = await t
      .dispatch(setLoopBudgetThunk({ maxTurns: 50 }))
      .unwrap();
    expect(taken.ok).toBe(true);
    expect(t.loop().budget.maxTurns).toBe(50);
  });

  it("lets a cost limit already set be cleared", async () => {
    const t = setup(newLoop({ maxCostUsd: 5 }), undefined, { model: LOCAL });
    const cleared = await t
      .dispatch(setLoopBudgetThunk({ maxCostUsd: 0 }))
      .unwrap();
    expect(cleared.ok).toBe(true);
    expect(t.loop().budget.maxCostUsd).toBe(0);
  });

  it("looks at the model an open to-do names", () => {
    const t = setup(newLoop({}));
    const state = t.getState();
    const named = {
      ...state,
      session: {
        ...state.session,
        taskPlan: {
          ...PLAN,
          items: [{ ...PLAN.items[0], model: "Llama" }, PLAN.items[1]],
        },
      },
    };
    expect(selectLoopCapProblems(state, t.loop())).toEqual({});
    expect(selectLoopCapProblems(named, t.loop()).cost).toContain("Llama");
  });
});
