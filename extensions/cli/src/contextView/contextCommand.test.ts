import type { ModelConfig } from "@continuedev/config-yaml";
import type { BaseLlmApi } from "@continuedev/openai-adapters";
import type { ChatHistoryItem } from "core/index.js";
import { summaryMessageText } from "core/util/summaryMessage.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RunBudget } from "../budget/runBudget.js";
import { setActiveRunBudget } from "../budget/runLimits.js";
import type { ServerState } from "../commands/serve.helpers.js";
import { getServeStateSnapshot } from "../commands/serve.messages.js";
import {
  getCurrentSession,
  setSessionPersistence,
  startNewSession,
} from "../session.js";
import { handleSlashCommands } from "../slashCommands.js";
import { streamChatResponse } from "../stream/streamChatResponse.js";
import { cacheMissSnapshot, resetCacheMiss } from "../util/cacheMiss.js";
import { resetCacheTally } from "../util/cacheTally.js";

import { contextRecord, liveSource } from "./current.js";
import { lastCapturedRequest, resetCapturedRequest } from "./lastRequest.js";

/* `/context` and `GET /state.context` over the real request path; only the
   model, the tools and the services are stand-ins. */

const CANARY = "canary-words-4410";
const SECRET = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");

const fake = vi.hoisted(() => ({
  history: [] as any[],
  model: undefined as any,
  mcp: [] as any[],
}));

vi.mock("../services/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/index.js")>();
  return {
    ...actual,
    services: {
      ...actual.services,
      systemMessage: {
        getSystemMessage: vi.fn(async () => "You are a test agent."),
        turnTail: vi.fn(() => undefined),
      },
      toolPermissions: {
        getState: () => ({ currentMode: "normal" }),
        getCurrentMode: () => "normal",
        isHeadless: () => false,
      },
      chatHistory: {
        isReady: () => true,
        getHistory: () => [...fake.history],
        addUserMessage: (content: string) =>
          fake.history.push({
            message: { role: "user", content },
            contextItems: [],
          }),
      },
      model: { getState: () => ({ model: fake.model }) },
      mcp: { getState: () => ({ tools: fake.mcp, connections: [] }) },
    },
  };
});

vi.mock("../stream/handleToolCalls.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRequestTools: vi.fn(async () =>
    ["Read", ...fake.mcp.map((t) => t.name)].map((name) => ({
      type: "function",
      function: {
        name,
        description: "A tool.",
        parameters: { type: "object" },
      },
    })),
  ),
  handleToolCalls: vi.fn(async ({ content }: { content: string }) => {
    fake.history.push({
      message: { role: "assistant", content },
      contextItems: [],
    });
    return false;
  }),
}));

const modelA = {
  name: "A",
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  defaultCompletionOptions: { contextLength: 200_000, maxTokens: 1000 },
} as ModelConfig;
const modelB = {
  ...modelA,
  name: "B",
  model: "claude-opus-5-5",
} as ModelConfig;

const user = (content: string): ChatHistoryItem => ({
  message: { role: "user", content },
  contextItems: [],
});

function llm(read = 0, write = 5000): BaseLlmApi {
  return {
    chatCompletionStream: vi.fn(async function* () {
      yield { choices: [{ index: 0, delta: { content: `answer ${CANARY}` } }] };
      yield {
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 20,
          prompt_tokens_details: {
            cached_tokens: read,
            cache_write_tokens: write,
          },
        },
      };
    }),
  } as unknown as BaseLlmApi;
}

async function turn(api = llm(), options = {}) {
  fake.history.push(user(`question ${CANARY} `.repeat(400)));
  await streamChatResponse(
    fake.history,
    fake.model,
    api,
    new AbortController(),
    { onContent: () => {} },
    false,
    options,
  );
}

const served = () =>
  getServeStateSnapshot({
    session: { ...getCurrentSession(), history: fake.history },
    isProcessing: false,
    pendingPermission: null,
  } as unknown as ServerState);

const command = async (input: string) =>
  (await handleSlashCommands(input, {} as any))?.output ?? "";

beforeEach(() => {
  setSessionPersistence(false);
  startNewSession();
  resetCapturedRequest();
  resetCacheMiss();
  resetCacheTally();
  setActiveRunBudget(undefined);
  fake.history = [];
  fake.model = modelA;
  fake.mcp = [];
});

describe("/context and GET /state.context", () => {
  it("before any request /context estimates the next one and /state has null", async () => {
    expect(served().context).toBeNull();
    const out = await command("/context");
    expect(out).toContain("Estimate for the next request");
    expect(out).toContain("System prompt");
    expect(out).toContain("File tools");
    expect(out).toContain("Memory:");
  });

  it("serves the same record /context prints, with no message text", async () => {
    await turn();
    await turn(llm(5000, 100));
    const { context, promptCache } = served();
    expect(context).toEqual(contextRecord(liveSource()));
    expect(context).toMatchObject({
      version: 1,
      basis: "last-request",
      model: {
        provider: "anthropic",
        model: modelA.model,
        windowTokens: 200_000,
      },
      usedTokens: 5220,
      scaled: true,
      estimated: true,
      totals: { input: 200, output: 40, cacheRead: 5000, cacheWrite: 5100 },
      cache: { readTokens: 5000, writeTokens: 100 },
    });
    expect(context!.cache!.prefixTokens).toBeGreaterThan(0);
    expect(context!.cache!.prefixTokens + context!.cache!.changedTokens).toBe(
      5200,
    );
    expect(context!.cache!.cause).toBeUndefined();
    expect(typeof context!.cost!.usd).toBe("number");
    expect(context!.sections.map((s) => s.id)).toContain("assistant");
    expect(JSON.stringify(context)).not.toContain(CANARY);
    expect(promptCache.readShare).toBeCloseTo(5000 / 10300, 3);

    const out = await command("/context");
    expect(out).toContain("Context: 5,220 of 200,000 tokens");
    expect(out).toContain("Same as the request before");
    expect(out).toContain("Prompt cache: 2 requests, 49% of input read");
    expect(out).not.toContain(CANARY);
    expect(await command("/context all")).toMatch(/Read\s+\d+\s+not called/);
    expect(await command("/context detail")).toMatch(/Read\s+\d+\s+not called/);
  });

  it("keeps ordinary tool and server names through the masker", async () => {
    fake.mcp = [
      { name: "get_access_token", serverName: "auth-service" },
      { name: "list_secrets", serverName: "vault" },
    ];
    await turn();
    const tools = served().context!.sections.find((s) => s.id === "tools")!;
    expect(tools.parts.map((p) => p.id)).toEqual(
      expect.arrayContaining([
        "mcp:auth-service",
        "mcp:vault",
        "builtin.files",
      ]),
    );
    expect(tools.parts.flatMap((p) => p.tools!.map((t) => t.name))).toEqual(
      expect.arrayContaining(["get_access_token", "list_secrets"]),
    );
  });

  it("masks a secret in an MCP server's name", async () => {
    fake.mcp = [{ name: "lookup", serverName: SECRET }];
    await turn();
    expect(JSON.stringify(served().context)).not.toContain(SECRET);
    expect(await command("/context")).not.toContain(SECRET);
  });

  it("estimates again after a compaction or a model switch", async () => {
    await turn();
    fake.model = modelB;
    const switched = await command("/context");
    expect(switched).toContain("Estimate for the next request");
    expect(switched).toContain(modelB.model);
    fake.model = modelA;
    fake.history.push({
      ...user(summaryMessageText("short")),
      conversationSummary: "short",
    });
    const { context } = served();
    expect(context).toMatchObject({ basis: "next-request", scaled: false });
    expect(context!.sections.map((s) => s.id)).toContain("summary");
  });

  it("ignores a subagent's requests and another session's", async () => {
    await turn();
    const mine = lastCapturedRequest();
    await turn(llm(), { persistSession: false, use: "subagent" });
    expect(lastCapturedRequest()).toBe(mine);
    startNewSession();
    expect(served().context).toBeNull();
  });

  it("shows budget progress in both", async () => {
    setActiveRunBudget(
      new RunBudget({
        limits: { maxBudgetUsd: 10 },
        model: { provider: modelA.provider, model: modelA.model },
        spentUsd: () => 2.5,
      }),
    );
    await turn();
    expect(served().context!.budgets).toEqual([
      expect.objectContaining({
        scope: "run",
        capUsd: 10,
        spentUsd: 2.5,
        fraction: 0.25,
      }),
    ]);
    expect(await command("/context")).toContain(
      "Run budget: $2.50 of $10.00 spent (25%), $7.50 left.",
    );
  });

  it("prints the memory section alone and refuses an unknown option", async () => {
    const out = await command("/context memory");
    expect(out.startsWith("Memory:")).toBe(true);
    expect(await command("/context nope")).toContain("Unknown /context option");
  });
});

describe("cache miss causes over the request path", () => {
  it("names a model switch", async () => {
    await turn();
    fake.model = modelB;
    await turn();
    expect(served().promptCache).toMatchObject({
      misses: 0,
      expectedRebuilds: 1,
      lastRebuild: { cause: "the model changed" },
    });
    expect(await command("/context")).toContain(
      "Prompt cache rebuilt once as expected (last: the model changed)",
    );
    expect(served().context!.cache).toMatchObject({
      prefixTokens: 0,
      cause: "the model changed",
    });
  });

  it("names a compaction, looking past its summary request", async () => {
    await turn();
    await streamChatResponse(
      [user("summarise")],
      modelA,
      llm(),
      new AbortController(),
      { onContent: () => {} },
      true,
      { persistSession: false },
    );
    expect(cacheMissSnapshot().misses).toBe(0);
    expect(cacheMissSnapshot().expectedRebuilds).toBeUndefined();
    fake.history.push({
      ...user(summaryMessageText("short")),
      conversationSummary: "short",
    });
    await turn();
    expect(cacheMissSnapshot()).toMatchObject({
      misses: 0,
      expectedRebuilds: 1,
      lastRebuild: { cause: "the conversation was compacted" },
    });
  });
});
