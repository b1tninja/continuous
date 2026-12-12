import type { CompletionOptions } from "../../index.js";
import { effortForServer } from "../localReasoning.js";
import { thinkingChoiceFromOptions } from "../localThinking.js";
import type { ServerThinking } from "../serverThinking.js";

/**
 * Models Ollama refused `think` for ("does not support thinking"), by
 * server and model, for this session. A name the rules know to think is no
 * proof the model on this server does.
 */
const refusedThink = new Set<string>();

const keyOf = (apiBase: string | undefined, model: string) =>
  `${apiBase ?? ""}\n${model}`;

/** Ollama answered that the model does not take `think`. */
export function isThinkNotSupportedError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e ?? "");
  return (
    /^HTTP 400\b/.test(message) && /does not support thinking/i.test(message)
  );
}

/** Remember that Ollama refused `think` for this model. */
export function rememberThinkRefused(
  apiBase: string | undefined,
  model: string,
): void {
  refusedThink.add(keyOf(apiBase, model));
}

/** Forget the refusals (tests). */
export function resetThinkRefused(): void {
  refusedThink.clear();
}

/**
 * The native `/api/chat` `think` for a request: undefined when the request
 * says nothing (Ollama's own default holds), `false` for off, and for on
 * the level the model names when `/api/show` lists named levels (gpt-oss:
 * low, medium, high), else `true`. Never `true` or a level to a model
 * `/api/show` says does not think, or that Ollama refused it for, since
 * that is a 400. Off is not sent to a model that cannot turn it off.
 */
export function ollamaThinkValue(
  options: Pick<CompletionOptions, "reasoning" | "reasoningBudgetTokens">,
  thinking: ServerThinking | undefined,
  where: { apiBase?: string; model: string },
): boolean | string | undefined {
  const choice = thinkingChoiceFromOptions(options);
  if (!choice) return undefined;
  if (choice === "off") return thinking?.offOk === false ? undefined : false;
  if (thinking?.thinks === false) return undefined;
  if (refusedThink.has(keyOf(where.apiBase, where.model))) return undefined;
  if (thinking?.levels?.length) {
    const level = choice === "on" ? "medium" : choice;
    return effortForServer(level, thinking.levels) ?? true;
  }
  return true;
}
