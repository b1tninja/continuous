import { bedrockCardFor, openWeightsWindow } from "./modelCards.js";
import { cardMakerProvider, openWeightCardFor } from "./openWeightCards.js";
import { Anthropic } from "./providers/anthropic.js";
import { Azure } from "./providers/azure.js";
import { Bedrock } from "./providers/bedrock.js";
import { BEDROCK_MODEL_CARDS } from "./providers/bedrockModelCards.generated.js";
import { Cohere } from "./providers/cohere.js";
import { CometAPI } from "./providers/cometapi.js";
import { Gemini } from "./providers/gemini.js";
import { Inception } from "./providers/inception.js";
import { MiniMax } from "./providers/minimax.js";
import { Mistral } from "./providers/mistral.js";
import { Ollama } from "./providers/ollama.js";
import { OpenAi } from "./providers/openai.js";
import { Vllm } from "./providers/vllm.js";
import { Voyage } from "./providers/voyage.js";
import { xAI } from "./providers/xAI.js";
import { zAI } from "./providers/zai.js";
import { LlmInfoWithProvider, ModelProvider, UseCase } from "./types.js";

export const allModelProviders: ModelProvider[] = [
  OpenAi,
  Gemini,
  Anthropic,
  Mistral,
  Voyage,
  Azure,
  Ollama,
  Vllm,
  Bedrock,
  Cohere,
  CometAPI,
  Inception,
  MiniMax,
  xAI,
  zAI,
];

export const allLlms: LlmInfoWithProvider[] = allModelProviders.flatMap(
  (provider) =>
    provider.models.map((model) => ({ ...model, provider: provider.id })),
);

/**
 * A Bedrock model id without what differs between its endpoints: the
 * inference-profile prefix (`us.`, `global.`), the trailing version
 * (`-v1:0`, `-1:0`) and a date stamp. Bedrock Mantle's `openai.gpt-oss-120b`
 * and bedrock-runtime's `openai.gpt-oss-120b-1:0` are the same model.
 */
export function bedrockModelStem(model: string): string {
  return model
    .replace(/^(?:us|eu|apac|jp|in|au|us-gov|global)\./i, "")
    .replace(/-v?\d+:\d+$/i, "")
    .replace(/-\d{8}$/, "");
}

const MANTLE_LIKE_PROVIDERS = ["bedrock-mantle", "bedrock"];

export function findLlmInfo(
  model: string,
  preferProviderId?: string,
): LlmInfoWithProvider | undefined {
  if (preferProviderId) {
    const provider = allModelProviders.find((p) => p.id === preferProviderId);
    const info = provider?.models.find((llm) =>
      llm.regex ? llm.regex.test(model) : llm.model === model,
    );
    if (info) {
      return {
        ...info,
        provider: preferProviderId,
      };
    }
  }
  // Bedrock and Mantle: the hand-written Bedrock list under either
  // endpoint's id, then the model cards, before another provider's loose
  // pattern (zAI's /glm-5/ would give Bedrock's GLM 5.3 GLM 5's window)
  if (preferProviderId && MANTLE_LIKE_PROVIDERS.includes(preferProviderId)) {
    const fromBedrock = bedrockInfoFor(model);
    if (fromBedrock) return fromBedrock;
  }
  const exact = allLlms.find((llm) =>
    llm.regex ? llm.regex.test(model) : llm.model === model,
  );
  if (exact) return exact;
  if (preferProviderId && MANTLE_LIKE_PROVIDERS.includes(preferProviderId)) {
    return undefined;
  }
  // An open-weight model on another hosted provider: the window its card
  // publishes (modelCards.ts), never for a server on this machine
  const window = openWeightsWindow(model, preferProviderId);
  if (window !== undefined && preferProviderId) {
    return { model, contextLength: window, provider: preferProviderId };
  }
  // Then the maker's own figure (openWeightCards.ts), only on the maker's own
  // API: a reseller may serve the model with less (qwen4-35b-a3b at 65,536
  // to 1,048,576), and a trained window taken as published would keep its
  // refusal from teaching the real one
  const card = openWeightCardFor(model);
  if (
    card?.contextLength &&
    preferProviderId &&
    cardMakerProvider(card) === preferProviderId
  ) {
    return {
      model,
      contextLength: card.contextLength,
      provider: preferProviderId,
    };
  }
  return undefined;
}

/** The same Bedrock model under its other endpoint's id, then its card. */
function bedrockInfoFor(model: string): LlmInfoWithProvider | undefined {
  const stem = bedrockModelStem(model);
  const info = Bedrock.models.find(
    (llm) =>
      (llm.regex ? llm.regex.test(model) : llm.model === model) ||
      bedrockModelStem(llm.model) === stem,
  );
  if (info) return { ...info, provider: "bedrock" };
  const card =
    bedrockCardFor(model) ??
    BEDROCK_MODEL_CARDS.find((c) => bedrockModelStem(c.model) === stem);
  return card ? { ...card, provider: "bedrock" } : undefined;
}

/** Models to suggest for a use case; a deprecated or retired model never is. */
export function getAllRecommendedFor(useCase: UseCase): LlmInfoWithProvider[] {
  return allLlms.filter(
    (llm) => !llm.lifecycle && llm.recommendedFor?.includes(useCase),
  );
}

export {
  buildFamilyIndex,
  cardFamilyKeys,
  familyKey,
  LOCAL_SERVER_PROVIDERS,
  openWeightsWindow,
} from "./modelCards.js";
export {
  openWeightCardFor,
  openWeightCardsReadOn,
  type OpenWeightCard,
} from "./openWeightCards.js";
export * from "./promptCache.js";
export * from "./providerErrors.js";
