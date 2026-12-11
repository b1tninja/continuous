/**
 * The provider names whose classes take OpenAI chat requests
 * (`BaseLLM.openAICompatible`: OpenAI and every class that extends it). A
 * list of names, so `cn` and the webview can ask without loading every
 * provider class; openAICompatibleProviders.vitest.ts keeps it in step.
 */
export const OPENAI_COMPATIBLE_PROVIDERS: readonly string[] = [
  "azure",
  "bedrock-mantle",
  "cerebras",
  "clawrouter",
  "cometapi",
  "deepinfra",
  "deepseek",
  "docker",
  "fireworks",
  "function-network",
  "groq",
  "inception",
  "kindo",
  "lemonade",
  "llamastack",
  "lmstudio",
  "mimo",
  "minimax",
  "mistral",
  "moonshot",
  "ncompass",
  "nebius",
  "nous",
  "novita",
  "nvidia",
  "openai",
  "openrouter",
  "ovhcloud",
  "relace",
  "sambanova",
  "scaleway",
  "siliconflow",
  "tars",
  "tensorix",
  "text-gen-webui",
  "together",
  "venice",
  "vllm",
  "voyage",
  "xAI",
  "zAI",
];

export function isOpenAICompatibleProvider(provider: string | undefined) {
  return !!provider && OPENAI_COMPATIBLE_PROVIDERS.includes(provider);
}
