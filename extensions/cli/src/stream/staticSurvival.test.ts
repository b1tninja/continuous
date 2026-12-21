import * as fs from "fs";
import * as path from "path";

import type { ModelConfig } from "@continuedev/config-yaml";
import type { BaseLlmApi } from "@continuedev/openai-adapters";
import type { ChatHistoryItem, Session, TaskPlan } from "core/index.js";
import { createLoop, startItemRun } from "core/util/loopMode.js";
import type { ChatCompletionFunctionTool } from "openai/resources.mjs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { compactChatHistory } from "../compaction.js";
import {
  environmentContextBlock,
  resetEnvironmentContextBlock,
} from "../environmentContext.js";
import { resetLoopMemory } from "../loop/loopSession.js";
import { getCurrentSession, startNewSession } from "../session.js";

import {
  enterScenarioDir,
  MODEL_ID,
  SCENARIO_DIR,
  scenarioSnapshot,
  SCENARIO_SETUP_TIMEOUT_MS,
} from "./segmentScenarios.js";
import { sentHistory } from "./sentHistory.js";
import { processStreamingResponse } from "./streamChatResponse.js";

/**
 * The invariant behind compaction in the CLI (static survival): what the
 * request carries once and keeps carrying (the system message with its rules
 * and agent file, the tools, the environment block, the change and date
 * notices, the task list, a Loop item's prompt and plan block, the first
 * request) is still in the request after any compaction, a second one, the
 * prune that makes a request fit, and a session saved and loaded again. A
 * sentinel goes in each; every sentinel of the first request must be in every
 * later one. Allowed to go: an editor or commands notice of a summarised turn
 * (told again when it still holds) and ordinary tool output.
 */

const summaries = vi.hoisted(() => ({ n: 0 }));
vi.mock("./streamChatResponse.js", async (original) => ({
  ...(await original<object>()),
  // The summariser: a fixed text that echoes nothing, so what survives does so
  // by construction, never because the model repeated it
  streamChatResponse: vi.fn(async (_h, _m, _a, _c, callbacks) => {
    const text = `MODEL-SUMMARY-${++summaries.n}`;
    callbacks?.onContent?.(text);
    return text;
  }),
}));

const main = vi.hoisted(() => ({ history: [] as ChatHistoryItem[] }));
vi.mock("../services/index.js", () => ({
  services: {
    systemMessage: { getSystemMessage: vi.fn() },
    toolPermissions: {
      getState: vi.fn(() => ({ currentMode: "enabled" })),
      isHeadless: vi.fn(() => false),
    },
    chatHistory: {
      isReady: vi.fn(() => true),
      getHistory: vi.fn(() => main.history),
    },
  },
}));
vi.mock("../services/ServiceContainer.js", () => ({
  serviceContainer: {
    get: vi.fn(async () => ({ config: { rules: [] } })),
    getSync: vi.fn(() => ({ value: undefined })),
    set: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}));
vi.mock("../util/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../hooks/lifecycleHooks.js", () => ({
  runPreCompactHooks: vi.fn(async () => undefined),
}));

const DAY = "2026-11-12";

const tool = (name: string, description: string) =>
  ({
    type: "function",
    function: { name, description, parameters: { type: "object" } },
  }) as ChatCompletionFunctionTool;
const TOOLS = [
  tool("Read", "Reads a file. TOOL-SENTINEL"),
  tool("TaskList", "The task list."),
];

const user = (content: string): ChatHistoryItem => ({
  message: { role: "user", content },
  contextItems: [],
});
const assistant = (content: string): ChatHistoryItem => ({
  message: { role: "assistant", content },
  contextItems: [],
});
let calls = 0;
const toolRound = (body = "ORDINARY-BODY"): ChatHistoryItem[] => {
  const id = `call-${++calls}`;
  return [
    {
      message: {
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id,
            type: "function",
            function: { name: "Read", arguments: "{}" },
          },
        ],
      },
      contextItems: [],
      toolCallStates: [
        {
          toolCallId: id,
          toolCall: {
            id,
            type: "function",
            function: { name: "Read", arguments: "{}" },
          },
          status: "done",
          parsedArgs: {},
          output: [{ name: "r", description: "", content: body }],
        },
      ],
    },
  ];
};

/** Four turns: the first request, a tool round, two more requests. */
function conversation(done = "Done."): ChatHistoryItem[] {
  return [
    user("FIRST-REQUEST-SENTINEL"),
    ...toolRound(),
    assistant("Read it."),
    user("Second request."),
    assistant(done),
    user("Third request."),
    ...toolRound(),
    assistant("Checked."),
    user("Fourth request."),
  ];
}

const PLAN: TaskPlan = {
  items: [
    { id: "1", text: "Write the lexer", status: "completed" },
    { id: "2", text: "LOOP-PLAN-SENTINEL", status: "in_progress" },
  ],
  updatedAt: `${DAY}T09:00:00.000Z`,
};

/** A fresh session with the environment, notices and the task list. */
function freshSession(opts: { loopAt?: number } = {}): Session {
  resetEnvironmentContextBlock();
  resetLoopMemory();
  const session = startNewSession();
  session.environment = {
    snapshot: { ...scenarioSnapshot("2026-11-10") },
    detail: "standard",
    notices: [
      {
        userTurn: 0,
        localDay: DAY,
        text: "CHANGE-NOTICE-SENTINEL",
        kind: "change",
      },
      { userTurn: 1, localDay: DAY, text: "DATE-NOTICE-SENTINEL" },
      { userTurn: 1, localDay: DAY, text: "COMMANDS-NOTICE", kind: "commands" },
    ],
  };
  session.taskPlan = {
    ...PLAN,
    items: [
      ...PLAN.items,
      { id: "3", text: "TASK-SENTINEL", status: "pending" },
    ],
  };
  if (opts.loopAt !== undefined) {
    const now = new Date(`${DAY}T09:00:00Z`);
    session.loop = startItemRun(
      createLoop(PLAN, { now, sessionTokens: 0 }),
      "2",
      opts.loopAt,
      now,
    );
  }
  return session;
}

const model = (contextLength = 200_000) =>
  ({
    name: "m",
    provider: "anthropic",
    model: MODEL_ID,
    defaultCompletionOptions: { contextLength, maxTokens: 1_000 },
  }) as ModelConfig;

let systemMessage = "";

/** The request runTurn sends for this history, as its text. */
async function requestText(
  history: ChatHistoryItem[],
  contextLength?: number,
): Promise<string> {
  main.history = history;
  const llmApi = {
    chatCompletionStream: vi.fn().mockResolvedValue({
      [Symbol.asyncIterator]: async function* () {
        yield { choices: [{ delta: { content: "ok" } }] };
      },
    }),
  } as unknown as BaseLlmApi;
  const sent = sentHistory(history);
  await processStreamingResponse({
    chatHistory: sent.history,
    userTurnBase: sent.userTurnBase,
    model: model(contextLength),
    llmApi,
    abortController: new AbortController(),
    systemMessage,
    tools: TOOLS,
  });
  const body = vi.mocked(llmApi.chatCompletionStream).mock.calls[0][0];
  const parts = body.messages.map((m) =>
    typeof m.content === "string"
      ? m.content
      : (m.content ?? []).map((p) => ("text" in p ? p.text : "")).join(""),
  );
  return [...parts, JSON.stringify(body.tools)].join("\n");
}

/** As the CLI commits a compaction: compacted, then the turns since. */
async function compactAt(
  history: ChatHistoryItem[],
  at: number,
  window?: number,
): Promise<ChatHistoryItem[]> {
  const result = await compactChatHistory(
    history.slice(0, at),
    model(window),
    {} as BaseLlmApi,
  );
  return [...result.compactedHistory, ...history.slice(at)];
}

const SENTINELS = [
  "AGENTS-SENTINEL",
  "ALWAYS-RULE-SENTINEL",
  "TOOL-SENTINEL",
  "CHANGE-NOTICE-SENTINEL",
  "DATE-NOTICE-SENTINEL",
  "TASK-SENTINEL",
  "FIRST-REQUEST-SENTINEL",
  "LOOP-PLAN-SENTINEL",
  "ITEM-PROMPT-SENTINEL",
];

/** The baseline sentinels `after` lost, as "what: SENTINEL". */
function lostFrom(baseline: string, after: string, what: string): string[] {
  const lost = SENTINELS.filter(
    (s) => baseline.includes(s) && !after.includes(s),
  );
  if (baseline.includes(environmentContextBlock())) {
    if (!after.includes(environmentContextBlock())) lost.push("ENV-BLOCK");
  }
  if (!after.includes(systemMessage)) lost.push("SYSTEM-MESSAGE");
  return lost.map((s) => `${what}: ${s}`);
}

/** Where a compaction may cut: before each user turn after the first. */
const turnStarts = (history: ChatHistoryItem[]) =>
  history
    .map((item, i) => (item.message.role === "user" && i > 0 ? i : -1))
    .filter((i) => i > 0);

describe("static survival in the CLI request", () => {
  beforeAll(async () => {
    enterScenarioDir();
    fs.writeFileSync(
      path.join(SCENARIO_DIR, "AGENTS.md"),
      "# Project\nAGENTS-SENTINEL\n",
    );
    fs.writeFileSync(
      path.join(SCENARIO_DIR, ".continue", "rules", "style.md"),
      "---\nname: style\n---\nALWAYS-RULE-SENTINEL\n",
    );
    const { constructSystemMessage } = await vi.importActual<
      typeof import("../systemMessage.js")
    >("../systemMessage.js");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${DAY}T09:00:00Z`));
    freshSession();
    systemMessage = await constructSystemMessage(
      "normal",
      undefined,
      undefined,
      false,
      {
        model: MODEL_ID,
      },
    );
  }, SCENARIO_SETUP_TIMEOUT_MS);
  afterEach(() => {
    summaries.n = 0;
  });

  it("the baseline carries every sentinel", async () => {
    freshSession();
    const text = await requestText(conversation());
    for (const s of SENTINELS.filter((s) => !/LOOP|ITEM/.test(s))) {
      expect(text).toContain(s);
    }
    expect(text).toContain(environmentContextBlock());
    expect(text).toContain("ORDINARY-BODY");
  });

  // A large window keeps a verbatim tail; a small one summarises everything
  for (const window of [200_000, 2_000]) {
    it(`after a compaction at every turn boundary, and a second one (window ${window})`, async () => {
      const history = conversation();
      freshSession();
      const baseline = await requestText(history);
      const lost: string[] = [];
      for (const at of turnStarts(history)) {
        freshSession();
        await requestText(history.slice(0, at));
        const once = await compactAt(history, at, window);
        const sent = await requestText(once);
        expect(sent).toContain("MODEL-SUMMARY-");
        lost.push(...lostFrom(baseline, sent, `at ${at}`));
        const more = [...once, assistant("More."), user("Fifth request.")];
        const twice = await compactAt(more, more.length - 1, window);
        lost.push(
          ...lostFrom(baseline, await requestText(twice), `again after ${at}`),
        );
      }
      expect(lost).toEqual([]);
    });
  }

  it("a small window summarises the turns; what survives is not their text", async () => {
    // The second turn is over the tail's budget, so it is summarised
    const history = conversation(`Done. ${"detail ".repeat(400)}`);
    freshSession();
    const last = turnStarts(history).at(-1)!;
    const sent = await requestText(await compactAt(history, last, 2_000));
    expect(sent).not.toContain("Second request.");
    expect(sent).toContain("quoted word for word:\n\nFIRST-REQUEST-SENTINEL");
  });

  it("a Loop item's prompt and plan block, before and after the run's start", async () => {
    const history = [
      ...conversation(),
      assistant("Ok."),
      user("ITEM-PROMPT-SENTINEL"),
      ...toolRound(),
      assistant("Working."),
      user("continue"),
    ];
    const itemAt = history.findIndex(
      (h) => h.message.content === "ITEM-PROMPT-SENTINEL",
    );
    freshSession({ loopAt: itemAt });
    const baseline = await requestText(history);
    expect(baseline).toContain("ITEM-PROMPT-SENTINEL");
    expect(baseline).toContain("LOOP-PLAN-SENTINEL");
    const lost: string[] = [];
    for (const at of turnStarts(history)) {
      freshSession({ loopAt: itemAt });
      const compacted = await compactAt(history, at);
      lost.push(
        ...lostFrom(baseline, await requestText(compacted), `loop at ${at}`),
      );
    }
    expect(lost).toEqual([]);
  });

  it("the prune that makes a request fit drops only the newest tool rounds", async () => {
    const big = `BIG-BODY ${"word ".repeat(8_000)}`;
    const history = [...conversation(), ...toolRound(big), ...toolRound(big)];
    freshSession();
    const baseline = await requestText(history);
    freshSession();
    const pruned = await requestText(history, 14_000);
    const bodies = (text: string) => text.split("BIG-BODY").length;
    expect(bodies(pruned)).toBeLessThan(bodies(baseline));
    expect(lostFrom(baseline, pruned, "pruned")).toEqual([]);
  });

  it("a session saved and loaded again, compacted or not", async () => {
    const history = conversation();
    freshSession();
    const baseline = await requestText(history);
    const compacted = await compactAt(history, turnStarts(history).at(-1)!);
    const saved = JSON.parse(
      JSON.stringify({ ...getCurrentSession(), history: compacted }),
    ) as Session;
    freshSession();
    Object.assign(getCurrentSession(), saved);
    const after = await requestText(getCurrentSession().history);
    expect(lostFrom(baseline, after, "round trip")).toEqual([]);
  });

  it("a session compacted before this change still loads and sends its summary", async () => {
    // The old shape: the history replaced by the system message and the
    // summary as an assistant message
    const old: ChatHistoryItem[] = [
      { message: { role: "system", content: "System" }, contextItems: [] },
      {
        message: { role: "assistant", content: "OLD-SUMMARY" },
        contextItems: [],
        conversationSummary: "OLD-SUMMARY",
      },
      user("Next request."),
    ];
    freshSession();
    const saved = JSON.parse(JSON.stringify(old)) as ChatHistoryItem[];
    const sent = await requestText(saved);
    expect(sent).toContain("OLD-SUMMARY");
    expect(sent).toContain(`Next request.\n\n${environmentContextBlock()}`);
    expect(sent).toContain("CHANGE-NOTICE-SENTINEL");
  });
});
