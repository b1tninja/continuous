import fs from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  getBedrockPriceList,
  setBedrockPriceList,
  type BedrockPriceList,
} from "./bedrockPriceListPricing";
import { calculateRequestCost } from "./calculateRequestCost";

/**
 * Every Bedrock model ID the repository knows (the hand-written list in
 * packages/llm-info/src/providers/bedrock.ts and the generated model cards)
 * against the price tables in calculateRequestCost.ts, with no downloaded
 * price list and no community catalogue: what the terminal agent prices
 * with, and what an IDE prices with before it has downloaded the AWS Price
 * List.
 *
 * A model with no price is listed in KNOWN_UNPRICED with the reason. A new
 * model ID without a price fails here, so the gap is seen when the model is
 * added and not when a run reports its cost as unknown.
 */

const PROBE = { promptTokens: 1000, completionTokens: 1000 };

function priced(model: string): boolean {
  return (
    calculateRequestCost("bedrock", model, PROBE, { community: false }) !== null
  );
}

/**
 * The `model: "..."` entries of a file in packages/llm-info. Read as text,
 * the way egressAllowlist.vitest.ts reads the source tree: an import from
 * outside core would move the root of core's build output.
 */
function modelIdsIn(file: string): string[] {
  const text = fs.readFileSync(
    path.resolve(__dirname, "../../../packages/llm-info/src/providers", file),
    "utf8",
  );
  return [...text.matchAll(/^\s*model: "([^"]+)",$/gm)].map((m) => m[1]);
}

const CATALOGUE: string[] = [
  ...new Set([
    ...modelIdsIn("bedrock.ts"),
    ...modelIdsIn("bedrockModelCards.generated.ts"),
  ]),
].sort();

/**
 * Why a group of catalogue IDs has no row in the price tables. The AWS Price
 * List was checked with this repository's own reader (parseBedrockOffer and
 * priceListPricing) on 2026-12-20: offer AmazonBedrock, region us-east-1,
 * version 20261211204013, published 2026-12-11.
 */
const REASONS = {
  notChat:
    "An embeddings, rerank, speech-to-speech or video model: it is not used as a chat model, and no text-token price is recorded for it",
  noMatchingRow:
    "The AWS Price List has no standard on-demand input and output row that the name match (nameMatchesModelId) ties to this ID. Some have a row under a name the ID does not spell (MistralLarge, MistralSmall, Mixtral8x7B, PixtralLarge2502, Nemotron-Nano-12B-V2-VL-BF16) that nobody has confirmed is this model, Llama 3.1 405B has batch rows only, and the rest have none. Cost unknown everywhere",
  openAiNoRow:
    "An OpenAI GPT model on Bedrock, priced from OpenAI's list (findBedrockOpenAIPricing): OPENAI_PRICES has no row for it and the AWS Price List has none either. Cost unknown everywhere",
  listOnly:
    "The AWS Price List has a standard input and output row for it, but no row was copied into BEDROCK_PRICING. An IDE prices it once it has downloaded the list (model information updates not off); the terminal agent, which does not download the list, reports its cost as unknown",
} as const;

const KNOWN_UNPRICED: Record<string, keyof typeof REASONS> = {
  "amazon.nova-2-5-sonic": "notChat",
  "amazon.nova-2-sonic-v1:0": "notChat",
  "amazon.titan-embed-g1-text-02": "notChat",
  "amazon.titan-embed-text-v1": "notChat",
  "amazon.titan-embed-text-v2:0": "notChat",
  "cohere.embed-english-v3": "notChat",
  "cohere.embed-multilingual-v3": "notChat",
  "cohere.embed-v4:0": "notChat",
  "cohere.rerank-v3-5:0": "notChat",
  "twelvelabs.pegasus-1-5-v1:0": "notChat",
  "ai21.jamba-1-5-large-v1:0": "noMatchingRow",
  "ai21.jamba-1-5-mini-v1:0": "noMatchingRow",
  "cohere.command-r-plus-v1:0": "noMatchingRow",
  "cohere.command-r-v1:0": "noMatchingRow",
  "deepseek.v3-v1:0": "noMatchingRow",
  "meta.llama3-1-405b-instruct-v1:0": "noMatchingRow",
  "mistral.mistral-7b-instruct-v0:2": "noMatchingRow",
  "mistral.mistral-large-2402-v1:0": "noMatchingRow",
  "mistral.mistral-small-2402-v1:0": "noMatchingRow",
  "mistral.mixtral-8x7b-instruct-v0:1": "noMatchingRow",
  "mistral.pixtral-large-2502-v1:0": "noMatchingRow",
  "moonshotai.kimi-k3.1": "noMatchingRow",
  "nvidia.nemotron-nano-12b-v2": "noMatchingRow",
  "nvidia.nemotron-nano-9b-v2": "noMatchingRow",
  "writer.palmyra-x4-v1:0": "noMatchingRow",
  "writer.palmyra-x5-v1:0": "noMatchingRow",
  "zai.glm-5.3": "noMatchingRow",
  "zai.glm-5.4": "noMatchingRow",
  "openai.gpt-5.6-cyber": "openAiNoRow",
  "openai.gpt-6-cyber": "openAiNoRow",
  "openai.gpt-6.2-astra": "openAiNoRow",
  "openai.gpt-6.2-sol": "openAiNoRow",
  "openai.gpt-daybreak-blue-6-luna": "openAiNoRow",
  "openai.gpt-daybreak-blue-6-sol": "openAiNoRow",
  "amazon.ergo-1.0": "listOnly",
  "deepseek.r1-v1:0": "listOnly",
  "deepseek.v3.1": "listOnly",
  "google.gemma-3-12b-it": "listOnly",
  "google.gemma-3-27b-it": "listOnly",
  "google.gemma-3-4b-it": "listOnly",
  "google.gemma-4-26b-a4b": "listOnly",
  "google.gemma-4-31b": "listOnly",
  "google.gemma-4-e2b": "listOnly",
  "meta.llama3-1-70b-instruct-v1:0": "listOnly",
  "meta.llama3-1-8b-instruct-v1:0": "listOnly",
  "meta.llama3-2-11b-instruct-v1:0": "listOnly",
  "meta.llama3-2-1b-instruct-v1:0": "listOnly",
  "meta.llama3-2-3b-instruct-v1:0": "listOnly",
  "meta.llama3-2-90b-instruct-v1:0": "listOnly",
  "meta.llama3-3-70b-instruct-v1:0": "listOnly",
  "meta.llama3-70b-instruct-v1:0": "listOnly",
  "meta.llama3-8b-instruct-v1:0": "listOnly",
  "minimax.minimax-m2": "listOnly",
  "minimax.minimax-m2.1": "listOnly",
  "mistral.devstral-2-123b": "listOnly",
  "mistral.magistral-small-2509": "listOnly",
  "mistral.voxtral-mini-3b-2507": "listOnly",
  "mistral.voxtral-small-24b-2507": "listOnly",
  "moonshot.kimi-k2-thinking": "listOnly",
  "moonshotai.kimi-k2-thinking": "listOnly",
  "moonshotai.kimi-k3": "listOnly",
  "nvidia.nemotron-nano-3-30b": "listOnly",
  "openai.gpt-oss-safeguard-120b": "listOnly",
  "openai.gpt-oss-safeguard-20b": "listOnly",
  "qwen.qwen3-235b-a22b-2507": "listOnly",
  "qwen.qwen3-235b-a22b-2507-v1:0": "listOnly",
  "qwen.qwen3-coder-480b-a35b-instruct": "listOnly",
  "qwen.qwen3-coder-480b-a35b-v1:0": "listOnly",
  "qwen.qwen3-next-80b-a3b": "listOnly",
  "qwen.qwen3-next-80b-a3b-instruct": "listOnly",
  "writer.palmyra-vision-7b": "listOnly",
  "xai.grok-4.3": "listOnly",
  "zai.glm-4.7": "listOnly",
  "zai.glm-4.7-flash": "listOnly",
};

describe("Bedrock catalogue prices", () => {
  let before: BedrockPriceList | undefined;
  beforeEach(() => {
    before = getBedrockPriceList();
    setBedrockPriceList(undefined);
  });
  afterEach(() => setBedrockPriceList(before));

  it("knows a useful number of Bedrock model IDs", () => {
    expect(CATALOGUE.length).toBeGreaterThan(100);
  });

  it("prices every catalogue model, or lists it as known to be unpriced with the reason", () => {
    const unpriced = CATALOGUE.filter((id) => !priced(id));
    const unlisted = unpriced.filter((id) => !(id in KNOWN_UNPRICED));
    expect(
      unlisted,
      `Bedrock model ID(s) with no price. Add a row to BEDROCK_PRICING (core/llm/utils/calculateRequestCost.ts) from the AWS Price List, recording the offer version it was read from, or add the ID to KNOWN_UNPRICED in this file with the reason:\n${unlisted.join("\n")}`,
    ).toEqual([]);
  });

  it("has no stale entry: a listed model is in the catalogue and still unpriced", () => {
    const stale = Object.keys(KNOWN_UNPRICED).filter(
      (id) => !CATALOGUE.includes(id) || priced(id),
    );
    expect(
      stale,
      `Remove from KNOWN_UNPRICED (now priced, or no longer in the catalogue):\n${stale.join("\n")}`,
    ).toEqual([]);
    for (const reason of Object.values(KNOWN_UNPRICED)) {
      expect(REASONS[reason].length).toBeGreaterThan(20);
    }
  });

  it("prices the Ministral 3 family from the AWS Price List", () => {
    // USE1-Ministral-3-8b-Instruct-input-tokens and -output-tokens: $0.00015
    // per 1K tokens each (offer version 20261211204013)
    const usage = { promptTokens: 1_000_000, completionTokens: 1_000_000 };
    const cost = (model: string) =>
      calculateRequestCost("bedrock", model, usage, { community: false });
    expect(cost("mistral.ministral-3-8b-instruct")?.cost).toBeCloseTo(0.3, 6);
    expect(cost("mistral.ministral-3-14b-instruct")?.cost).toBeCloseTo(0.4, 6);
    expect(cost("mistral.ministral-3-3b-instruct")?.cost).toBeCloseTo(0.2, 6);
    expect(cost("mistral.ministral-3-8b-instruct")?.breakdown).toContain(
      "Prices: AWS Price List, us-east-1 on-demand",
    );
    expect(cost("mistral.ministral-3-8b-instruct")?.priceSource?.url).toContain(
      "pricing.us-east-1.amazonaws.com",
    );
  });
});
