import type { ModelConfig } from "@continuedev/config-yaml";
import { isLocalApiBase } from "core/llm/localServers.js";
import {
  thinkingFieldsFor,
  type ThinkingChoice,
  type ThinkingEngine,
  type ThinkingTarget,
} from "core/llm/localThinking.js";
import { thinkingOfFacts } from "core/llm/serverFacts.js";
import { storedServerFacts } from "core/llm/serverFactsStore.js";

/** The address each local provider uses when the config names none. */
const DEFAULT_LOCAL_BASES: Record<string, string> = {
  ollama: "http://localhost:11434/v1/",
  lmstudio: "http://localhost:1234/v1/",
  "llama.cpp": "http://localhost:8000/",
  llamafile: "http://localhost:8000/",
};

/**
 * The server software a provider names. The CLI's `ollama` provider talks
 * to Ollama's `/v1` (packages/openai-adapters), so it takes Ollama's `/v1`
 * mapping.
 */
const PROVIDER_ENGINES: Record<string, ThinkingEngine> = {
  ollama: "ollama",
  lmstudio: "lmstudio",
  vllm: "vllm",
  "llama.cpp": "llama.cpp",
};

const CHOICES = new Set<string>(["off", "low", "medium", "high", "max"]);

/** What is known of the model's local server: stored facts, then the provider. */
function targetFor(model: ModelConfig, apiBase: string): ThinkingTarget {
  let stored;
  try {
    stored = storedServerFacts(apiBase, model.model);
  } catch {
    stored = undefined;
  }
  const target: ThinkingTarget = {
    ...thinkingOfFacts(stored),
    model: model.model,
  };
  target.engine ??= PROVIDER_ENGINES[model.provider];
  return target;
}

/**
 * The extra body fields a use's thinking effort adds for this model: on a
 * local server, the fields that server reads for off or the level
 * (core/llm/localThinking.ts, the mapping the IDE uses); on a hosted
 * provider, `reasoning_effort` for a level and nothing for off, as before.
 * Undefined when there is nothing to add.
 */
export function thinkingBodyFor(
  model: ModelConfig,
  effort: string | undefined,
): Record<string, unknown> | undefined {
  if (!effort || !CHOICES.has(effort)) return undefined;
  const apiBase = model.apiBase ?? DEFAULT_LOCAL_BASES[model.provider];
  if (!apiBase || !isLocalApiBase(apiBase)) {
    return effort === "off" ? undefined : { reasoning_effort: effort };
  }
  const fields = thinkingFieldsFor(
    effort as ThinkingChoice,
    targetFor(model, apiBase),
  );
  const body: Record<string, unknown> = {};
  if (fields.reasoning_effort !== undefined) {
    body.reasoning_effort = fields.reasoning_effort;
  }
  if (fields.enable_thinking !== undefined) {
    body.chat_template_kwargs = { enable_thinking: fields.enable_thinking };
  }
  return Object.keys(body).length > 0 ? body : undefined;
}
