import type { ChatHistoryItem, RuleWithSource, TaskPlan, Tool } from "core";
import type { EnvironmentNotice } from "core/util/environmentMessages";
import { compileChatMessages } from "core/llm/countTokens";
import {
  firstRequestToQuote,
  withQuotedFirstRequest,
} from "core/util/compactionPlan";
import { createLoop, startItemRun } from "core/util/loopMode";
import { describe, expect, it } from "vitest";
import type { RootState } from "../store";
import { applySummaryToSession } from "../slices/sessionSlice";
import { buildChatRequest } from "./buildChatRequest";
import { CLAUDE, ideState, msg, scenarioEnvironment } from "./segmentScenarios";

/**
 * Static survival: what the request tells the model once (the base prompt,
 * the tools, the rules, AGENTS.md, the environment, the notices, the task
 * list, a Loop run's prompt and plan, the first request) is still in it after
 * everything that rewrites history: a compaction at any turn, a second one,
 * the block drop, "Choose what to keep", a session saved and loaded, a tool
 * change that waited. Each source carries a sentinel; the baseline request
 * has them all, and every rebuilt request must too, except what the person
 * removed themselves.
 */

const S = {
  base: "BASE-PROMPT-SENTINEL",
  tool: "TOOL-DESCRIPTION-SENTINEL",
  skills: "SKILL-LIST-SENTINEL",
  always: "ALWAYS-RULE-SENTINEL",
  agents: "AGENTS-MD-SENTINEL",
  globFirst: "GLOB-FIRST-MESSAGE-SENTINEL",
  globTool: "GLOB-TOOL-RESULT-SENTINEL",
  envBlock: "ENV-BLOCK-SENTINEL",
  systemLine: "SYSTEM-LINE-SENTINEL",
  change: "CHANGE-NOTICE-SENTINEL",
  date: "DATE-NOTICE-SENTINEL",
  task: "TASK-ITEM-SENTINEL",
  first: "FIRST-REQUEST-SENTINEL",
} as const;
const LOOP = {
  plan: "LOOP-PLAN-SENTINEL",
  item: "ITEM-PROMPT-SENTINEL",
} as const;

const rule = (
  name: string,
  text: string,
  extra: Partial<RuleWithSource> = {},
): RuleWithSource =>
  ({ name, rule: text, source: "rules-block", ...extra }) as RuleWithSource;

const RULES: RuleWithSource[] = [
  rule("always", S.always, { alwaysApply: true }),
  rule("AGENTS.md", S.agents, {
    alwaysApply: true,
    source: "agentFile" as never,
    sourceFile: "file:///repo/AGENTS.md",
  }),
  rule("ts", S.globFirst, { globs: "**/*.ts" }),
  rule("py", S.globTool, { globs: "**/*.py" }),
];

const tool = (name: string, description: string): Tool => ({
  type: "function",
  displayTitle: name,
  wouldLikeTo: name,
  isCurrently: name,
  hasAlready: name,
  readonly: true,
  group: "Built-In",
  function: {
    name,
    description,
    parameters: { type: "object", properties: {} },
  },
});

const TOOLS = [
  tool("read_file", `Read a file. ${S.tool}`),
  tool("read_skill", `Skills:\nname: lexing\ndescription: ${S.skills}`),
  tool("task_list", "Keep the task list."),
];

const FILLER = "lorem ipsum dolor sit amet ".repeat(400);

/** A user turn, its tool round when `call` is given, and the answer. */
function turn(n: number, call?: string): ChatHistoryItem[] {
  const out: ChatHistoryItem[] = [msg("user", `request ${n}`)];
  if (call) {
    const toolCall = {
      id: call,
      type: "function" as const,
      function: { name: "read_file", arguments: '{"filepath":"parser.py"}' },
    };
    out.push(
      msg("assistant", "", {
        message: {
          id: `a-${call}`,
          role: "assistant",
          content: "",
          toolCalls: [toolCall],
        },
        toolCallStates: [
          {
            toolCallId: call,
            toolCall,
            status: "done",
            parsedArgs: { filepath: "parser.py" },
            output: [
              {
                name: "parser.py",
                description: "",
                content: "def parse(): pass",
                uri: { type: "file", value: "file:///repo/src/parser.py" },
              },
            ],
          },
        ],
      } as Partial<ChatHistoryItem>),
    );
  }
  out.push(msg("assistant", `answer ${n} ${FILLER}`));
  return out;
}

function history(): ChatHistoryItem[] {
  const first = msg("user", `${S.first}: fix the lexer`, {
    contextItems: [
      {
        name: "lexer.ts",
        description: "",
        content: "export const a = 1;",
        uri: { type: "file", value: "file:///repo/src/lexer.ts" },
        id: { providerTitle: "file", itemId: "lexer" },
      },
    ],
  });
  return [
    first,
    msg("assistant", `answer 0 ${FILLER}`),
    ...turn(1, "call-py"),
    ...turn(2),
    ...turn(3),
    ...turn(4),
    msg("user", "request 5"),
  ];
}

const PLAN: TaskPlan = {
  items: [{ id: "1", text: `${S.task} add tests`, status: "pending" }],
  updatedAt: "2026-11-07T10:00:00.000Z",
};

function environment(notices: EnvironmentNotice[]) {
  const env = scenarioEnvironment();
  return {
    ...env,
    strings: {
      ...env.strings!,
      firstMessageBlock: `<context name="environment">\n${S.envBlock}\n</context>`,
      systemLine: `${env.strings!.systemLine} ${S.systemLine}`,
    },
    notices,
  };
}

function withSession(
  state: RootState,
  session: Partial<RootState["session"]>,
): RootState {
  return { ...state, session: { ...state.session, ...session } };
}

function baseState(): RootState {
  const state = ideState({
    model: { ...CLAUDE, baseAgentSystemMessage: `You code. ${S.base}` },
    history: history(),
    rules: RULES,
    taskPlan: PLAN,
  });
  state.config.config.tools = TOOLS;
  return withSession(state, {
    environment: environment([
      {
        userTurn: 1,
        localDay: "2026-11-07",
        kind: "change",
        text: `<context name="environment-update">\n${S.change}\n</context>`,
      },
      {
        userTurn: 2,
        localDay: "2026-11-08",
        kind: "date",
        text: `<context name="environment-update">\n${S.date}\n</context>`,
      },
    ] as EnvironmentNotice[]),
  });
}

/** Everything the request sends: messages, tools and the task list. */
function sent(state: RootState): string {
  const r = buildChatRequest(state);
  return JSON.stringify([
    r.messages,
    r.activeTools.map((t) => t.function.description),
    r.taskListMessage ?? null,
  ]);
}

/** The same request after core's block drop on a small window. */
function sentAfterDrop(state: RootState, window: number): string {
  const r = buildChatRequest(state);
  const { compiledChatMessages, didPrune } = compileChatMessages({
    modelName: r.model.model,
    msgs: [...r.messages, ...(r.taskListMessage ? [r.taskListMessage] : [])],
    knownContextLength: window,
    maxTokens: 1_000,
    supportsImages: false,
    tools: r.activeTools,
  });
  expect(didPrune).toBe(true);
  return JSON.stringify([
    compiledChatMessages,
    r.activeTools.map((t) => t.function.description),
  ]);
}

const missing = (
  text: string,
  sentinels: readonly string[],
  allowed: readonly string[] = [],
) => sentinels.filter((s) => !text.includes(s) && !allowed.includes(s));

/** The quote the summary paths make, then the summary itself. */
function summaryFor(state: RootState, index: number): string {
  return withQuotedFirstRequest(
    "The work so far.",
    firstRequestToQuote(state.session.history, index + 1, (t) => t.length / 4),
  );
}

function compactAt(state: RootState, index: number): RootState {
  const session = structuredClone(state.session);
  applySummaryToSession(session, index, summaryFor(state, index));
  return withSession(state, session);
}

/** Item indexes a compaction can end at: the item before each user turn. */
function turnBoundaries(state: RootState): number[] {
  return state.session.history
    .map((item, i) => (i > 0 && item.message.role === "user" ? i - 1 : -1))
    .filter((i) => i >= 0);
}

const ALL = Object.values(S);

describe("static survival in the IDE request", () => {
  it("the baseline request carries every sentinel", () => {
    expect(missing(sent(baseState()), ALL)).toEqual([]);
  });

  it("survives a compaction at every turn boundary", () => {
    const state = baseState();
    for (const at of turnBoundaries(state)) {
      expect({ at, lost: missing(sent(compactAt(state, at)), ALL) }).toEqual({
        at,
        lost: [],
      });
    }
  });

  it("survives a second compaction", () => {
    const [a, , b] = turnBoundaries(baseState());
    const twice = compactAt(compactAt(baseState(), a), b);
    expect(missing(sent(twice), ALL)).toEqual([]);
  });

  it("survives the block drop, with and without a summary", () => {
    expect(missing(sentAfterDrop(baseState(), 14_000), ALL)).toEqual([]);
    const [at] = turnBoundaries(baseState());
    expect(
      missing(sentAfterDrop(compactAt(baseState(), at), 10_000), ALL),
    ).toEqual([]);
  });

  it("survives Choose what to keep removing the first turns", () => {
    const state = baseState();
    // The first turn; then also the second, whose tool result matched a rule
    for (const upTo of [2, 5]) {
      const h = state.session.history.map((item, i) =>
        i < upTo ? { ...item, removedByUser: { turn: true } } : item,
      );
      const removed = withSession(state, { history: h });
      // The person removed the first request; the rest is not theirs to lose
      expect({ upTo, lost: missing(sent(removed), ALL, [S.first]) }).toEqual({
        upTo,
        lost: [],
      });
      // The system message is the same bytes: the cache keeps its head
      expect(buildChatRequest(removed).messages[0]).toEqual(
        buildChatRequest(state).messages[0],
      );
    }
  });

  it("removing a middle turn leaves the system message and the first message as they were", () => {
    const [at] = turnBoundaries(baseState());
    for (const state of [baseState(), compactAt(baseState(), at)]) {
      // Turn 2 ("request 2" and its answer), after the summary when there is one
      const middle = state.session.history.findIndex(
        (item) => item.message.content === "request 2",
      );
      const h = state.session.history.map((item, i) =>
        i === middle || i === middle + 1
          ? { ...item, removedByUser: { turn: true } }
          : item,
      );
      const removed = withSession(state, { history: h });
      const before = buildChatRequest(state).messages;
      const after = buildChatRequest(removed).messages;
      expect(after[0]).toEqual(before[0]);
      expect(after[1]).toEqual(before[1]);
      expect(missing(sent(removed), ALL)).toEqual([]);
    }
  });

  it("survives Choose what to keep removing the tool result that matched a rule", () => {
    const state = baseState();
    const h = state.session.history.map((item) =>
      item.toolCallStates?.length
        ? { ...item, removedByUser: { toolResults: ["call-py"] } }
        : item,
    );
    expect(missing(sent(withSession(state, { history: h })), ALL)).toEqual([]);
  });

  it("survives a session saved and loaded", () => {
    const [at] = turnBoundaries(baseState());
    for (const state of [baseState(), compactAt(baseState(), at)]) {
      const loaded = withSession(
        state,
        JSON.parse(JSON.stringify(state.session)),
      );
      expect(missing(sent(loaded), ALL)).toEqual([]);
      expect(sent(loaded)).toBe(sent(state));
    }
  });

  it("survives a waiting tool change being applied", () => {
    const state = baseState();
    const changed = {
      ...state,
      config: {
        ...state.config,
        config: {
          ...state.config.config,
          tools: [...TOOLS, tool("grep", "Search.")],
        },
      },
    };
    const held = withSession(changed, {
      sentToolList: { key: "", tools: TOOLS } as never,
      applyToolChangesNext: true,
    });
    expect(missing(sent(held), ALL)).toEqual([]);
  });
});

describe("static survival of a Loop run", () => {
  function loopState(): RootState {
    const state = baseState();
    const h = [
      ...history().slice(0, 4),
      msg("user", `${LOOP.item}: do item 1`),
      ...turn(6),
      ...turn(7),
      ...turn(8),
      msg("user", "go on"),
    ];
    const at = 4;
    const plan: TaskPlan = {
      items: [{ id: "1", text: `${LOOP.plan} item`, status: "in_progress" }],
      updatedAt: PLAN.updatedAt,
    };
    const T0 = new Date(PLAN.updatedAt);
    return withSession(state, {
      history: h as RootState["session"]["history"],
      taskPlan: plan,
      loop: startItemRun(
        createLoop(plan, { now: T0, sessionTokens: 0 }),
        "1",
        at,
        T0,
      ),
    });
  }
  const IN_RUN = [
    S.base,
    S.tool,
    S.always,
    S.agents,
    S.envBlock,
    S.systemLine,
    LOOP.plan,
    LOOP.item,
  ];

  it("the run's request carries its prompt, plan and the static head", () => {
    expect(missing(sent(loopState()), IN_RUN)).toEqual([]);
  });

  it("keeps the item prompt and plan when a summary covers them", () => {
    const state = loopState();
    for (const at of turnBoundaries(state).filter((i) => i >= 4)) {
      expect({ at, lost: missing(sent(compactAt(state, at)), IN_RUN) }).toEqual(
        { at, lost: [] },
      );
    }
  });
});
