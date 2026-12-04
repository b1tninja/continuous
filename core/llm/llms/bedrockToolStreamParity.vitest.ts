import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import {
  bedrockRepairsStreamedToolInput,
  bedrockStreamsToolInputCleanly,
  bedrockToolsNeedNonStreaming,
  isStreamingToolUseUnsupportedError,
  repairStreamedToolInput,
  toolInputParses,
} from "./bedrockHelpers";

// Loaded at run time from a path held in a variable, not with a static import,
// for the reason given in bedrockOneHourCache.vitest.ts.
const ADAPTER_HELPERS = pathToFileURL(
  resolve(
    __dirname,
    "../../../packages/openai-adapters/src/apis/bedrockHelpers.ts",
  ),
).href;

type Twin = typeof import("./bedrockHelpers");
let adapter: Pick<
  Twin,
  | "bedrockRepairsStreamedToolInput"
  | "bedrockStreamsToolInputCleanly"
  | "bedrockToolsNeedNonStreaming"
  | "isStreamingToolUseUnsupportedError"
  | "repairStreamedToolInput"
  | "toolInputParses"
>;

beforeAll(async () => {
  adapter = await import(/* @vite-ignore */ ADAPTER_HELPERS);
});

/**
 * Q48, the half that needs no facts file: the tool-streaming decisions exist
 * twice (core and the adapters package, which cannot import each other), and
 * a model id must get the same answer from both. The ids cover each entry of
 * every list, a near miss of each, and models that match none.
 */
const MODELS = [
  "meta.llama4-maverick-17b-instruct-v1:0",
  "us.meta.llama4-scout-17b-instruct-v1:0",
  "meta.llama3-1-70b-instruct-v1:0",
  "meta.llama3-1-8b-instruct-v1:0",
  "us.meta.llama3-3-70b-instruct-v1:0",
  "meta.llama3-2-90b-instruct-v1:0",
  "mistral.mistral-large-2407-v1:0",
  "mistral.mistral-large-2402-v1:0",
  "mistral.mistral-large-3-675b-instruct",
  "us.mistral.pixtral-large-2502-v1:0",
  "mistral.devstral-2-123b",
  "writer.palmyra-x4-v1:0",
  "writer.palmyra-x5-v1:0",
  "writer.palmyra-x6-v1:0",
  "qwen.qwen3-32b-v1:0",
  "qwen.qwen3-coder-30b-a3b-v1:0",
  "qwen.qwen3-next-80b-a3b",
  "anthropic.claude-sonnet-4-5-20250929-v1:0",
  "us.anthropic.claude-opus-4-6-v1",
  "amazon.nova-pro-v1:0",
  "us.amazon.nova-2-lite-v1:0",
  "openai.gpt-oss-120b-1:0",
  "deepseek.v3.2",
  "moonshotai.kimi-k2-thinking",
  "claude-sonnet-5",
  "",
];

describe("Bedrock tool streaming: core and the adapter agree", () => {
  for (const model of MODELS) {
    it(`${model || "(empty id)"}`, () => {
      expect(adapter.bedrockToolsNeedNonStreaming(model)).toBe(
        bedrockToolsNeedNonStreaming(model),
      );
      expect(adapter.bedrockStreamsToolInputCleanly(model)).toBe(
        bedrockStreamsToolInputCleanly(model),
      );
      for (const env of [
        {},
        { CONTINUE_BEDROCK_REPAIR_STREAMED_TOOL_INPUT: "1" },
      ]) {
        expect(adapter.bedrockRepairsStreamedToolInput(model, env)).toBe(
          bedrockRepairsStreamedToolInput(model, env),
        );
      }
    });
  }

  it("the lists are not empty on either side (a twin that matches nothing agrees with itself)", () => {
    expect(bedrockToolsNeedNonStreaming("qwen.qwen3-32b-v1:0")).toBe(true);
    expect(adapter.bedrockToolsNeedNonStreaming("qwen.qwen3-32b-v1:0")).toBe(
      true,
    );
    expect(bedrockStreamsToolInputCleanly("amazon.nova-pro-v1:0")).toBe(true);
    expect(adapter.bedrockStreamsToolInputCleanly("amazon.nova-pro-v1:0")).toBe(
      true,
    );
  });
});

describe("Bedrock streamed tool input: core and the adapter agree", () => {
  const INPUTS = [
    "",
    "  ",
    "{}",
    '{"path": "a.txt"}',
    'path": "a.txt"}',
    '{"path": "a.txt"',
    '{"path": "a.txt", "n": 1',
    '{"path": "a.tx',
    "{",
    '{"unknown": "x"}',
    'unknown": "x"}',
    "[1, 2",
    "not json",
  ];
  const ALLOWED: (readonly string[] | undefined)[] = [undefined, ["path", "n"]];

  for (const input of INPUTS) {
    it(`${JSON.stringify(input)}`, () => {
      expect(adapter.toolInputParses(input)).toBe(toolInputParses(input));
      for (const allowedKeys of ALLOWED) {
        expect(adapter.repairStreamedToolInput(input, { allowedKeys })).toBe(
          repairStreamedToolInput(input, { allowedKeys }),
        );
      }
    });
  }

  it("the refusal check reads the same message", () => {
    const refused = new Error(
      "This model doesn't support tool use in streaming mode.",
    );
    for (const e of [refused, new Error("throttled"), "text", undefined]) {
      expect(adapter.isStreamingToolUseUnsupportedError(e)).toBe(
        isStreamingToolUseUnsupportedError(e),
      );
    }
    expect(isStreamingToolUseUnsupportedError(refused)).toBe(true);
  });
});
