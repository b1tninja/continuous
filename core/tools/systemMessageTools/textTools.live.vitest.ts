import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ChatMessage, PromptLog, ToolCallDelta } from "../../index.js";
import Bedrock from "../../llm/llms/Bedrock";
import {
  assembleStreamedCalls,
  textStreamReport,
  type TextStreamReport,
} from "../../test/assembleStreamedCalls.js";
import { fillerTools, REAL_TOOLS } from "../../test/liveToolCallTools.js";
import { addSystemMessageToolsToSystemMessage } from "./buildToolsSystemMessage";
import { interceptSystemToolCalls } from "./interceptSystemToolCalls";
import { SystemMessageToolCodeblocksFramework } from "./toolCodeblocks";

/**
 * Live check of tool calls written as text (the codeblock format of
 * ./toolCodeblocks, for a model with no native tool calls): the 266 tools are
 * described in the system message, no native tools are sent, and the stream
 * goes through interceptSystemToolCalls. Three prompts (one call, three calls,
 * talk then call), reasoning off and on.
 *
 * Asserted for every stream: no call without a name. Two defects found on
 * 2026-12-20 are reported as a table and as known failures, so a fix shows as
 * a change of result:
 * - a call was recognised but its arguments are empty although the raw text
 *   had argument text (qwen3-coder and Nova Lite write `TOOL_ARG:` where the
 *   format has `BEGIN_ARG:`);
 * - the raw text has a call marker but no call was recognised (Ministral
 *   writes `[TOOL_CALLS]name`);
 * - a call was recognised but its arguments are cut off (`{"dirPath":`,
 *   Ministral, seen once in 12 requests: reported, not asserted).
 * The parser reads the first two forms now (2026-12-20), so the models that
 * showed them are asserted like the others; they stay as separate tests so a
 * regression names the model. A model's format varies from run to run: a
 * single failure is worth a second run before it is believed.
 *
 * Opt-in, and paid: 5 models x 6 requests of under 26k input tokens (the 266
 * tools), well under a dollar. It is beside the parser it exercises, not the
 * Bedrock suites:
 *
 *   RUN_LIVE_PROVIDER_TESTS=1 RUN_BEDROCK_LIVE=1 npx vitest run tools/systemMessageTools/textTools.live.vitest.ts
 *
 * Knobs: LIVE_MODELS (comma-separated), AWS_REGION. Credentials:
 * AWS_BEARER_TOKEN_BEDROCK or the default chain.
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

/** Models seen to lose the arguments of a recognised call. Remove when fixed. */
const KNOWN_LOSE_ARGUMENTS = /qwen|nova/i;
/** Models seen to write a call marker no call is made of. Remove when fixed. */
const KNOWN_UNRECOGNISED = /ministral/i;

/** Models seen to end a call with arguments that are cut off (reported only). */
const KNOWN_BAD_ARGUMENTS = /ministral/i;

const PROMPTS = [
  { name: "one call", text: "Read README.md with the read_file tool." },
  {
    name: "three calls",
    text: "Make all three of these tool calls in this one reply: read_file README.md, read_file NOTES.md, and ls src.",
  },
  {
    name: "talk then call",
    text: "First write two sentences saying what you will do, then list the src directory with the ls tool.",
  },
];

interface Row {
  model: string;
  scenario: string;
  raw: string;
  error?: string;
  report?: TextStreamReport;
}

const rows: Row[] = [];

async function* asBatches(
  llm: Bedrock,
  messages: ChatMessage[],
  reasoning: boolean,
  tap: (text: string) => void,
): AsyncGenerator<ChatMessage[], PromptLog | undefined> {
  for await (const message of llm.streamChat(
    messages,
    new AbortController().signal,
    {
      maxTokens: reasoning ? 2048 : 1024,
      // as repeatable as a model allows: the known-failure tests rely on it
      temperature: reasoning ? undefined : 0,
      reasoning: reasoning ? true : undefined,
      reasoningBudgetTokens: reasoning ? 1024 : undefined,
    },
  )) {
    if (message.role === "assistant") {
      if (typeof message.content === "string") tap(message.content);
      else
        for (const part of message.content) {
          if (part.type === "text") tap(part.text);
        }
    }
    yield [message];
  }
  return undefined;
}

async function run(
  model: string,
  prompt: (typeof PROMPTS)[number],
  reasoning: boolean,
): Promise<Row> {
  const row: Row = {
    model,
    scenario: `reasoning=${reasoning} | ${prompt.name}`,
    raw: "",
  };
  try {
    const framework = new SystemMessageToolCodeblocksFramework();
    const system = addSystemMessageToolsToSystemMessage(
      framework,
      "You are a coding assistant working in a repository.",
      [...REAL_TOOLS, ...fillerTools(263)],
    );
    const llm = new Bedrock({
      model,
      region: REGION,
      capabilities: { tools: false },
    });
    const deltas: ToolCallDelta[] = [];
    const stream = interceptSystemToolCalls(
      asBatches(
        llm,
        [
          { role: "system", content: system },
          { role: "user", content: prompt.text },
        ],
        reasoning,
        (t) => (row.raw += t),
      ),
      new AbortController(),
      framework,
      // The parser binds a value written without its parameter's name only
      // when it knows the tools
      [...REAL_TOOLS, ...fillerTools(263)],
    );
    for await (const batch of stream) {
      for (const m of batch) {
        if (m.role === "assistant") deltas.push(...(m.toolCalls ?? []));
      }
    }
    row.report = textStreamReport(row.raw, assembleStreamedCalls(deltas));
  } catch (e) {
    row.error = e instanceof Error ? e.message : String(e);
  }
  return row;
}

live("text-format tool calls (live)", () => {
  afterAll(() => {
    const line = (r: Row) =>
      r.error
        ? `${r.model} | ${r.scenario} | ERROR ${r.error.split("\n")[0]}`
        : `${r.model} | ${r.scenario} | calls=${r.report!.calls.length} markers=${r.report!.markers} argBlocks=${r.report!.argumentBlocks} nameless=${r.report!.nameless} lostArgs=${r.report!.lostArguments} unrecognised=${r.report!.unrecognised} badArgs=${r.report!.badArguments} | ${r
            .report!.calls.map((c) => `${c.name || "<NO NAME>"}(${c.args})`)
            .join(" ")}`;
    console.log(["TEXT TOOLS", ...rows.map(line)].join("\n"));
  });

  describe.each(MODELS)("%s", (model) => {
    beforeAll(async () => {
      for (const reasoning of [false, true]) {
        for (const prompt of PROMPTS) {
          rows.push(await run(model, prompt, reasoning));
        }
      }
    }, 900_000);

    it("every request was answered, and no call has no name", () => {
      const mine = rows.filter((r) => r.model === model);
      expect(mine.filter((r) => r.error).map((r) => r.error)).toEqual([]);
      expect(
        mine
          .filter((r) => r.report?.nameless)
          .map((r) => `${r.scenario}: ${r.raw}`),
      ).toEqual([]);
    });
  });

  const defects = (
    pick: (r: TextStreamReport) => number,
    known: RegExp,
    wantKnown: boolean,
  ) =>
    rows
      .filter((r) => r.report && known.test(r.model) === wantKnown)
      .filter((r) => pick(r.report!) > 0)
      .map((r) => `${r.model} | ${r.scenario}: ${JSON.stringify(r.raw)}`);

  const ranAny = (known: RegExp, wantKnown: boolean) =>
    rows.some((r) => r.report && known.test(r.model) === wantKnown);

  describe("arguments the model wrote reach the call", () => {
    it("models not known to lose them", (ctx) => {
      if (!ranAny(KNOWN_LOSE_ARGUMENTS, false)) ctx.skip();
      expect(
        defects((r) => r.lostArguments, KNOWN_LOSE_ARGUMENTS, false),
      ).toEqual([]);
    });
    // Found 2026-12-20: TOOL_ARG written for BEGIN_ARG. The parser reads it
    // now, so these models are held to the same result as the others.
    it("models that used to lose them (qwen3-coder, Nova Lite)", (ctx) => {
      if (!ranAny(KNOWN_LOSE_ARGUMENTS, true)) ctx.skip();
      expect(
        defects((r) => r.lostArguments, KNOWN_LOSE_ARGUMENTS, true),
      ).toEqual([]);
    });
  });

  describe("every call marker is recognised", () => {
    it("models not known to write one that is not", (ctx) => {
      if (!ranAny(KNOWN_UNRECOGNISED, false)) ctx.skip();
      expect(defects((r) => r.unrecognised, KNOWN_UNRECOGNISED, false)).toEqual(
        [],
      );
    });
    // Found 2026-12-20: Ministral's [TOOL_CALLS]name form. Read now.
    it("models that used to write one that is not (Ministral)", (ctx) => {
      if (!ranAny(KNOWN_UNRECOGNISED, true)) ctx.skip();
      expect(defects((r) => r.unrecognised, KNOWN_UNRECOGNISED, true)).toEqual(
        [],
      );
    });
  });

  describe("arguments of a recognised call are complete JSON", () => {
    it("models not known to cut them off", (ctx) => {
      if (!ranAny(KNOWN_BAD_ARGUMENTS, false)) ctx.skip();
      expect(
        defects((r) => r.badArguments, KNOWN_BAD_ARGUMENTS, false),
      ).toEqual([]);
    });
    // Seen once in 12 requests (2026-12-20), so not a known failure: it.fails
    // would go red on the runs that do not show it. Reported, not asserted.
    it("models known to cut them off (Ministral): reported only", () => {
      const seen = defects((r) => r.badArguments, KNOWN_BAD_ARGUMENTS, true);
      console.log(`CUT-OFF ARGUMENTS (Ministral): ${seen.length} request(s)`);
      for (const line of seen) console.log(`  ${line}`);
    });
  });
});
