/**
 * Open-weight model cards (providers/openWeightModelCards.generated.ts): the
 * maker's own figures for models published as weights, so a model released
 * last week is known by name before any hand-written list has it.
 *
 * A card is found by the whole family key of the name (`familyKey` in
 * modelCards.ts): `Qwen/Qwen4-35B-A3B`, `qwen/qwen4-35b-a3b:tee` and
 * `qwen4-35b-a3b` are the same card; `qwen4-35b-a3b-abliterated` is not,
 * and neither is a name that only contains another's.
 *
 * What a card may decide depends on where the model runs:
 * - the maker's own API (DeepSeek's for a deepseek-ai card) with no exact
 *   entry of its own: the window, as a published one. A reseller is not
 *   given it: resellers serve one model with windows from a sixteenth of
 *   the trained one to all of it, and their refusal teaches the real one;
 * - any provider: behaviour (reasoning, tool calls);
 * - a server on the person's machine: behaviour only (reasoning, tool calls,
 *   images) and the sampling defaults to show. The window there is what the
 *   server was started with, and the output limit is the server's; a card
 *   never overrides what the server reports and never sets a limit that is
 *   sent. Its window is shown only as the trained maximum.
 */
import { familyKey } from "./modelCards.js";
import {
  OPEN_WEIGHT_CARDS_READ_ON,
  OPEN_WEIGHT_MODEL_CARDS,
} from "./providers/openWeightModelCards.generated.js";

export interface OpenWeightCard {
  /** The repo's model name, lower-cased (`qwen4-35b-a3b`). */
  model: string;
  displayName?: string;
  /** The Hugging Face repo the maker publishes the weights in. */
  hfRepo?: string;
  /** The trained window (`max_position_embeddings`), else the maker's listing. */
  contextLength?: number;
  /** Where `contextLength` came from. */
  contextSource?: string;
  /** The maker's or OpenRouter's output limit; never sent to a local server. */
  maxCompletionTokens?: number;
  outputSource?: string;
  reasoning?: boolean;
  toolCall?: boolean;
  images?: boolean;
  behaviourSource?: string;
  /** The maker's sampling defaults (`generation_config.json`). */
  temperature?: number;
  topP?: number;
  topK?: number;
  samplingSource?: string;
}

/** The date the generated cards were read (YYYY-MM-DD). */
export const openWeightCardsReadOn: string = OPEN_WEIGHT_CARDS_READ_ON;

let byKey: Map<string, OpenWeightCard> | undefined;

/** The card whose family key is exactly the model name's, if any. */
export function openWeightCardFor(model: string): OpenWeightCard | undefined {
  if (!byKey) {
    byKey = new Map();
    for (const card of OPEN_WEIGHT_MODEL_CARDS) {
      const key = familyKey(card.model);
      if (key && !byKey.has(key)) byKey.set(key, card);
    }
  }
  const key = familyKey(model);
  return key ? byKey.get(key) : undefined;
}

/**
 * The Continuous provider that is the maker's own API, by the vendor of the
 * card's Hugging Face repo. Only there is the card's window the served one.
 */
const MAKER_PROVIDERS: Record<string, string> = {
  "deepseek-ai": "deepseek",
  mistralai: "mistral",
  moonshotai: "moonshot",
  minimaxai: "minimax",
  "zai-org": "zAI",
  xiaomimimo: "mimo",
};

export function cardMakerProvider(card: OpenWeightCard): string | undefined {
  const vendor = card.hfRepo?.split("/")[0]?.toLowerCase();
  return vendor ? MAKER_PROVIDERS[vendor] : undefined;
}
