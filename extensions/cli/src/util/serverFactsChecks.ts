import type { ModelConfig } from "@continuedev/config-yaml";
import { configChecks, type ConfigCheck } from "core/llm/configChecks.js";
import { isLocalApiBase } from "core/llm/localServers.js";
import {
  serverEndpoint,
  storedServerFacts,
  type StoredServerFacts,
} from "core/llm/serverFactsStore.js";
import { findCapacityLimit } from "core/util/measuredCapacity.js";

/** The parts of a model config the checks read. */
export type CheckedModel = Pick<
  ModelConfig,
  "provider" | "model" | "apiBase" | "contextLength" | "capabilities"
> & {
  defaultCompletionOptions?: { maxTokens?: number; contextLength?: number };
};

/** A model on a local OpenAI-compatible server, the kind that is asked. */
export function isLocalOpenAIModel(m: CheckedModel): boolean {
  return m.provider === "openai" && !!m.apiBase && isLocalApiBase(m.apiBase);
}

/** What the model's local server last said (core/llm/serverFactsStore.ts). */
export function serverFactsOf(
  m: CheckedModel,
  file?: string,
): StoredServerFacts | undefined {
  if (!isLocalOpenAIModel(m) || !m.model) return undefined;
  try {
    return storedServerFacts(m.apiBase, m.model, file);
  } catch {
    return undefined;
  }
}

function capability(
  list: CheckedModel["capabilities"],
  name: string,
): boolean | undefined {
  if (!Array.isArray(list)) return undefined;
  return (list as unknown[]).includes(name) ? true : undefined;
}

/** The settings of a model config that disagree with its server. */
export function checksForModel(m: CheckedModel, file?: string): ConfigCheck[] {
  const server = serverFactsOf(m, file);
  if (!server || !m.model) return [];
  let capacity;
  try {
    capacity = findCapacityLimit({
      provider: m.provider,
      apiBase: m.apiBase,
      model: m.model,
    });
  } catch {
    capacity = undefined;
  }
  const tools = capability(m.capabilities, "tool_use");
  const images = capability(m.capabilities, "image_input");
  return configChecks({
    model: m.model,
    endpoint: serverEndpoint(m.apiBase),
    configured: {
      contextLength:
        m.contextLength ?? m.defaultCompletionOptions?.contextLength,
      maxTokens: m.defaultCompletionOptions?.maxTokens,
      ...(tools === undefined ? {} : { tools }),
      ...(images === undefined ? {} : { images }),
    },
    server,
    ...(capacity ? { capacity } : {}),
  });
}
