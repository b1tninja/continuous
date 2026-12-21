import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ChatMessage, ToolCallDelta } from "../../index.js";
import {
  assembleStreamedCalls,
  nativeStreamProblems,
  shapeLine,
} from "../../test/assembleStreamedCalls.js";
import {
  fillerTools,
  REAL_TOOLS,
  THREE_CALLS_PROMPT,
} from "../../test/liveToolCallTools.js";
import Bedrock from "./Bedrock";

/**
 * Live check of what Bedrock models stream for native tool calls, and that the
 * shared matcher (core/tools/streamedToolCalls.ts, used by the IDE reducer and
 * the CLI) merges it into complete calls. Three parallel calls are asked for
 * with 3 tools, with 266 tools (the three plus 263 fillers, as a large MCP
 * server makes), and with 266 tools and reasoning on.
 *
 * Invariants per stream, which the merge relies on:
 * - every tool-call delta carries an id or an index;
 * - every delta without a name shares its id or index with an earlier named
 *   delta;
 * - every merged call has a name and arguments that parse to an object with
 *   the tool's required keys.
 * A model that makes fewer than three calls is not a failure. One compact
 * shape line per stream is printed, so a run documents what each model sends
 * (T is reasoning, [id,name] a delta with both, [id] one with the id only).
 *
 * Opt-in, and paid: 5 models x 3 requests of a few hundred output tokens each
 * (the 266-tool requests carry about 26k input tokens), well under a dollar:
 *
 *   RUN_LIVE_PROVIDER_TESTS=1 RUN_BEDROCK_LIVE=1 npx vitest run llm/llms/Bedrock.toolCallShapes.live.vitest.ts
 *
 * Knobs: LIVE_MODELS (comma-separated), AWS_REGION. Credentials:
 * AWS_BEARER_TOKEN_BEDROCK or the default chain. To refresh the offline
 * fixtures from a run, see CONTRIBUTING.md, "Live provider tests".
 */
const live =
  process.env.RUN_LIVE_PROVIDER_TESTS === "1" &&
  process.env.RUN_BEDROCK_LIVE === "1"
    ? describe
    : (name: string, fn: () => void) =>
        describe.skip(
          `${name} (skipped: set RUN_LIVE_PROVIDER_TESTS=1 and RUN_BEDROCK_LIVE=1)`,
          fn,
        );

const REGION = process.env.AWS_REGION ?? "us-east-1";

const MODELS = (
  process.env.LIVE_MODELS ??
  "qwen.qwen3-coder-30b-a3b-v1:0,us.amazon.nova-lite-v1:0,openai.gpt-oss-120b-1:0,mistral.ministral-3-8b-instruct,us.anthropic.claude-haiku-4-5-20251001-v1:0"
)
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

const SCENARIOS: { name: string; tools: number; reasoning: boolean }[] = [
  { name: "3 tools", tools: 3, reasoning: false },
  { name: "266 tools", tools: 266, reasoning: false },
  { name: "266 tools, reasoning", tools: 266, reasoning: true },
];

interface Capture {
  model: string;
  scenario: string;
  chunks: ChatMessage[];
  error?: string;
}

const captures: Capture[] = [];

async function capture(
  model: string,
  scenario: (typeof SCENARIOS)[number],
): Promise<Capture> {
  const result: Capture = { model, scenario: scenario.name, chunks: [] };
  try {
    const llm = new Bedrock({
      model,
      region: REGION,
      capabilities: { tools: true },
    });
    const tools = [...REAL_TOOLS, ...fillerTools(scenario.tools - 3)];
    for await (const message of llm.streamChat(
      [{ role: "user", content: THREE_CALLS_PROMPT }],
      new AbortController().signal,
      {
        tools,
        maxTokens: scenario.reasoning ? 2048 : 1024,
        reasoning: scenario.reasoning ? true : undefined,
        reasoningBudgetTokens: scenario.reasoning ? 1024 : undefined,
      },
    )) {
      result.chunks.push(message);
    }
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
  }
  return result;
}

function deltasOf(chunks: ChatMessage[]): ToolCallDelta[] {
  return chunks.flatMap((c) =>
    c.role === "assistant" ? (c.toolCalls ?? []) : [],
  );
}

live("Bedrock native tool-call shapes (live)", () => {
  afterAll(() => {
    if (!captures.length) return;
    console.log(
      [
        "SHAPES (T reasoning, [id,name] delta with id and name, [id] id only, [id,args] id and arguments)",
        ...captures.map(
          (c) =>
            `${c.model} | ${c.scenario} | ${
              c.error
                ? `ERROR ${c.error.split("\n")[0]}`
                : `calls=${assembleStreamedCalls(deltasOf(c.chunks)).length} ${shapeLine(c.chunks as never)}`
            }`,
        ),
      ].join("\n"),
    );
  });

  describe.each(MODELS)("%s", (model) => {
    const mine: Capture[] = [];

    beforeAll(async () => {
      for (const scenario of SCENARIOS) {
        const c = await capture(model, scenario);
        mine.push(c);
        captures.push(c);
      }
    }, 600_000);

    it.each(SCENARIOS.map((s) => s.name))(
      "%s: ids, names and arguments survive the merge",
      (scenario) => {
        const c = mine.find((m) => m.scenario === scenario)!;
        expect(c.error, "the request failed").toBeUndefined();
        const deltas = deltasOf(c.chunks);
        const calls = assembleStreamedCalls(deltas);
        console.log(
          `LIVE ${model} | ${scenario} | calls=${calls
            .map((x) => `${x.name || "<NO NAME>"}(${x.args})`)
            .join(" ")}`,
        );
        expect(nativeStreamProblems(deltas)).toEqual([]);
      },
    );
  });
});
