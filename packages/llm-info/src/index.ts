import { Anthropic } from "./providers/anthropic.js";
import { Azure } from "./providers/azure.js";
import { Bedrock } from "./providers/bedrock.js";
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
  const exact = allLlms.find((llm) =>
    llm.regex ? llm.regex.test(model) : llm.model === model,
  );
  if (exact) return exact;
  // The same Bedrock model under its other endpoint's id
  if (preferProviderId && MANTLE_LIKE_PROVIDERS.includes(preferProviderId)) {
    const stem = bedrockModelStem(model);
    const bedrock = allModelProviders.find((p) => p.id === "bedrock");
    const info = bedrock?.models.find(
      (llm) => bedrockModelStem(llm.model) === stem,
    );
    if (info) return { ...info, provider: "bedrock" };
  }
  return undefined;
}

/** Models to suggest for a use case; a deprecated or retired model never is. */
export function getAllRecommendedFor(useCase: UseCase): LlmInfoWithProvider[] {
  return allLlms.filter(
    (llm) => !llm.lifecycle && llm.recommendedFor?.includes(useCase),
  );
}

export * from "./promptCache.js";
export * from "./providerErrors.js";
