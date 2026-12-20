import { ModelConfig } from "@continuedev/config-yaml";
import { BaseLlmApi } from "@continuedev/openai-adapters";
import type { ChatHistoryItem } from "core/index.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "../util/logger.js";

import { processStreamingResponse } from "./streamChatResponse.js";

vi.mock("../util/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const SECRET_ARG = "SENTINEL-ARGUMENT-VALUE";
const SECRET_ID = "SENTINEL-CALL-ID-1234";

const model = {
  provider: "bedrock",
  model: "test-model",
  defaultCompletionOptions: { contextLength: 10000, maxTokens: 100 },
} as ModelConfig;

const tools = [
  {
    type: "function",
    function: {
      name: "Read",
      description: "Read",
      parameters: {
        type: "object",
        properties: { filepath: { type: "string" } },
        required: ["filepath"],
      },
    },
  },
] as any;

const history: ChatHistoryItem[] = [
  { message: { role: "user", content: "go" }, contextItems: [] },
];

async function reply(deltas: unknown[]) {
  const llmApi = {
    chatCompletionStream: vi.fn().mockResolvedValue({
      [Symbol.asyncIterator]: async function* () {
        for (const d of deltas) {
          yield { choices: [{ delta: d }] };
        }
      },
    }),
  } as unknown as BaseLlmApi;
  return processStreamingResponse({
    chatHistory: history,
    model,
    llmApi,
    abortController: new AbortController(),
    systemMessage: "sys",
    tools,
  });
}

/** The evidence text of the one warning, when there was one. */
function evidence(): string | undefined {
  const calls = vi.mocked(logger.warn).mock.calls;
  return calls.length
    ? (calls[0][1] as { evidence: string }).evidence
    : undefined;
}

describe("tool call evidence (CLI)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("records the same entry shape as the IDE for a first delta without an index and a later one with it", async () => {
    await reply([
      {
        tool_calls: [
          { id: SECRET_ID, function: { arguments: `{"filepath":` } },
        ],
      },
      { reasoning_content: "hm" },
      {
        tool_calls: [{ index: 0, function: { arguments: `"${SECRET_ARG}"}` } }],
      },
    ]);
    const text = evidence() ?? "";
    expect(text).toContain("Conditions: nameless-with-arguments");
    expect(text).toContain("Provider: bedrock");
    expect(text).toContain("Model: test-model");
    expect(text).toContain("Tools: native, dialect unspecified, 1 offered");
    const lines = text
      .split("\n")
      .filter((l) => l.trim().startsWith("#"))
      .map((l) => l.trim());
    expect(lines).toEqual([
      "#0 id=first name=0 index=none args=12",
      `#1 id=none name=0 index=0 args=${SECRET_ARG.length + 3} thinking-before`,
    ]);
    expect(text).toContain("result given to the model: This tool call");
    expect(text).not.toContain(SECRET_ARG);
    expect(text).not.toContain(SECRET_ID);
    expect(String(vi.mocked(logger.warn).mock.calls[0][0])).not.toContain(
      SECRET_ARG,
    );
  });

  it("records nothing for a clean reply", async () => {
    await reply([
      {
        tool_calls: [
          {
            id: SECRET_ID,
            index: 0,
            function: { name: "Read", arguments: `{"filepath":"a"}` },
          },
        ],
      },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("records a stray delta that was dropped, and a call to a tool not offered", async () => {
    await reply([
      {
        tool_calls: [
          { id: "A", index: 0, function: { name: "", arguments: "" } },
        ],
      },
      {
        tool_calls: [
          { id: "B", index: 1, function: { name: "Nope", arguments: "{}" } },
        ],
      },
    ]);
    const text = evidence() ?? "";
    expect(text).toContain("phantom-dropped");
    expect(text).toContain("tool-not-offered");
    expect(text).toContain("dropped as a stray delta");
    expect(text).toContain("There is no tool named Nope.");
  });

  it("lists the first 40 and the last 10 deltas of a 500-delta reply", async () => {
    const deltas: unknown[] = [
      {
        tool_calls: [{ id: SECRET_ID, index: 0, function: { arguments: "{" } }],
      },
    ];
    for (let i = 1; i < 500; i++) {
      deltas.push({ tool_calls: [{ index: 0, function: { arguments: " " } }] });
    }
    await reply(deltas);
    const lines = (evidence() ?? "")
      .split("\n")
      .filter((l) => l.trim().startsWith("#"));
    expect(lines).toHaveLength(50);
    expect(lines[40].trim().startsWith("#490 ")).toBe(true);
    expect(lines[49].trim().startsWith("#499 ")).toBe(true);
  });
});
