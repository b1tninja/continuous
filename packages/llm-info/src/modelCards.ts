/**
 * Windows from the Amazon Bedrock model cards
 * (providers/bedrockModelCards.generated.ts), used two ways:
 *
 * - for Bedrock and Bedrock Mantle, a model ID the hand-written list in
 *   providers/bedrock.ts does not have;
 * - for an open-weight model served by another hosted provider (OpenRouter,
 *   Together, an OpenAI-compatible endpoint), matched by its family name:
 *   `Qwen/Qwen3-Coder-30B-A3B-Instruct`, `openai/gpt-oss-120b:free` and
 *   Bedrock's `qwen.qwen3-coder-30b-a3b-instruct` are the same model. Only
 *   the window is taken there: a card's output cap is Bedrock's service
 *   limit, not the model's.
 *
 * Never for a server on the person's machine (Ollama, LM Studio, llama.cpp):
 * there the window is what the server was started with, and for Ollama it
 * is what the request asks to load.
 */
import { BEDROCK_MODEL_CARDS } from "./providers/bedrockModelCards.generated.js";
import type { LlmInfo } from "./types.js";

type CardInfo = Omit<LlmInfo, "provider">;

/** Providers whose window comes from the server itself, never from a card. */
export const LOCAL_SERVER_PROVIDERS: readonly string[] = [
  "ollama",
  "msty",
  "lmstudio",
  "llama.cpp",
  "llamafile",
  "lemonade",
  "docker",
  "text-gen-webui",
  "transformers.js",
  "vllm",
  "huggingface-tgi",
];

/**
 * Vendors whose models are published as open weights, so other providers
 * serve them under the same family name. For OpenAI and Google only the
 * open families (gpt-oss, Gemma) count.
 */
const OPEN_WEIGHT_VENDORS: Record<string, (stem: string) => boolean> = {
  qwen: () => true,
  meta: () => true,
  mistral: () => true,
  deepseek: () => true,
  moonshot: () => true,
  moonshotai: () => true,
  minimax: () => true,
  zai: () => true,
  nvidia: () => true,
  ai21: () => true,
  openai: (stem) => stem.startsWith("gpt-oss"),
  google: (stem) => stem.startsWith("gemma"),
};

/** Name parts that do not change the model's window. */
const NEUTRAL_PARTS = new Set([
  "instruct",
  "it",
  "chat",
  "fp8",
  "fp16",
  "bf16",
  "int4",
  "int8",
  "awq",
  "gptq",
  "gguf",
  "mlx",
]);

/**
 * A model name reduced to what identifies the model: lowercased, without
 * the provider's prefix (`Qwen/`, `qwen.`), a variant tag (`:free`), a
 * Bedrock version (`-v1:0`) or neutral parts (`-Instruct`, `-FP8`), and with
 * only letters and digits left. `Llama-3.3-70B-Instruct` and
 * `llama3-3-70b-instruct` both give `llama3370b`.
 */
export function familyKey(name: string): string {
  let s = name.trim().toLowerCase();
  s = s.slice(s.lastIndexOf("/") + 1);
  s = s.replace(/-v?\d+:\d+$/, "").replace(/:[a-z0-9._-]*$/, "");
  return s
    .split(/[-_.\s]+/)
    .filter((part) => part && !NEUTRAL_PARTS.has(part))
    .join("")
    .replace(/[^a-z0-9]/g, "");
}

/** `qwen.qwen3-32b` -> `qwen`; undefined when the ID has no vendor part. */
function vendorOf(id: string): string | undefined {
  const dot = id.indexOf(".");
  return dot > 0 ? id.slice(0, dot) : undefined;
}

/**
 * A key specific enough to match without the vendor: it starts with a name
 * of three letters or more (`qwen3...`, `kimi...`, `glm...`), not a bare
 * version like DeepSeek's `v31`.
 */
function specificEnough(key: string): boolean {
  return /^[a-z]{3,}/.test(key);
}

/** The keys an open-weight card is found under; none for a closed model. */
export function cardFamilyKeys(id: string): string[] {
  const vendor = vendorOf(id);
  if (!vendor) return [];
  const stem = id.slice(vendor.length + 1);
  const open = OPEN_WEIGHT_VENDORS[vendor];
  if (!open || !open(stem)) return [];
  const keys = [familyKey(id)];
  const bare = familyKey(stem);
  if (specificEnough(bare) && !keys.includes(bare)) keys.push(bare);
  return keys;
}

/**
 * Family key -> window. Two cards that give one key different windows (a
 * model on two endpoints that disagree) keep the smaller, so a window is
 * never taken as larger than some card says.
 */
export function buildFamilyIndex(
  cards: readonly CardInfo[],
): Map<string, number> {
  const index = new Map<string, number>();
  for (const card of cards) {
    if (!card.contextLength) continue;
    for (const key of cardFamilyKeys(card.model)) {
      const known = index.get(key);
      index.set(
        key,
        known === undefined
          ? card.contextLength
          : Math.min(known, card.contextLength),
      );
    }
  }
  return index;
}

let familyIndex: Map<string, number> | undefined;

/**
 * The published window of an open-weight model served by `provider`, found
 * by family name. Undefined for a local server, an unknown family, or no
 * provider at all.
 */
export function openWeightsWindow(
  model: string,
  provider: string | undefined,
): number | undefined {
  if (!provider || LOCAL_SERVER_PROVIDERS.includes(provider)) return undefined;
  familyIndex ??= buildFamilyIndex(BEDROCK_MODEL_CARDS);
  const key = familyKey(model);
  return key ? familyIndex.get(key) : undefined;
}

/** A Bedrock model card by exact model ID (runtime or Mantle). */
export function bedrockCardFor(model: string): CardInfo | undefined {
  return BEDROCK_MODEL_CARDS.find((card) => card.model === model);
}
