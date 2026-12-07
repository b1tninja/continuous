const DEFAULT_MAX_TOKENS = 4096;
/**
 * The window assumed for a model nobody configured, published or reported.
 * 128,000 is the most common window on the Bedrock model cards
 * (packages/llm-info/src/providers/bedrockModelCards.generated.ts): Llama
 * 3.1 to 3.3, gpt-oss, Gemma 3, DeepSeek, Command R and most current open
 * models. A model with less is corrected by its first refusal
 * (llm/learnedLimits.ts). Ollama has its own, smaller default, because there
 * the window is the `num_ctx` the request asks the server to load.
 */
const DEFAULT_CONTEXT_LENGTH = 128_000;
const DEFAULT_PRUNING_LENGTH = 128000;
const DEFAULT_REASONING_TOKENS = 2048;

const PROXY_URL = "http://localhost:65433";

const DEFAULT_MAX_CHUNK_SIZE = 500; // 512 - buffer for safety (in case of differing tokenizers)
const DEFAULT_MAX_BATCH_SIZE = 64;

export enum LLMConfigurationStatuses {
  VALID = "valid",
  MISSING_API_KEY = "missing-api-key",
  MISSING_ENV_SECRET = "missing-env-secret",
}

export enum NEXT_EDIT_MODELS {
  MERCURY_CODER = "mercury-coder",
  INSTINCT = "instinct",
}

export {
  DEFAULT_CONTEXT_LENGTH,
  DEFAULT_MAX_BATCH_SIZE,
  DEFAULT_MAX_CHUNK_SIZE,
  DEFAULT_MAX_TOKENS,
  DEFAULT_PRUNING_LENGTH,
  DEFAULT_REASONING_TOKENS,
  PROXY_URL,
};
