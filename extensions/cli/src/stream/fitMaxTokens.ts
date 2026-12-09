import { fitCompiledRequest } from "core/llm/requestFit.js";

/** What the fit needs of the model config: a small local shape. */
interface FitModel {
  model?: string;
  provider?: string;
  contextLength?: number;
  defaultCompletionOptions?: { maxTokens?: number; contextLength?: number };
}

/**
 * The output cap a request sends, and the ceiling a thinking-budget raise may
 * not pass. Both are whole numbers, and both are absent when no cap is
 * configured (nothing is sent then, and the provider's own default applies).
 */
export interface SentCap {
  maxTokens?: number;
  ceiling?: number;
}

/**
 * Fit the configured `maxTokens` the way core does before it sends a request
 * (core/llm/requestFit.ts): never above the model's published output limit,
 * never above the room the window has left after the prompt, always whole.
 *
 * `promptTokens` is the count `validateContextLength` already made; this does
 * not tokenize. Without it the window check is skipped and only the model's
 * limit applies. A model config that names no window leaves cn on its default
 * window, which is a stand-in and not a limit, so it never shortens a reply.
 *
 * The ceiling is returned but cannot reach the adapters on this path: their
 * thinking-budget raise (`maxTokensAboveThinkingBudget` in
 * packages/openai-adapters) takes a `ceiling` argument that only core's own
 * request path fills, from `maxTokensCeiling` on its completion options.
 * The chat body cn sends has no such field, and adding one is an adapter
 * change. Until then the raise can pass the ceiling on the cn path, and only
 * when a thinking budget is set.
 */
export function fitSentCap(
  model: FitModel,
  promptTokens: number | undefined,
): SentCap {
  const configured = model.defaultCompletionOptions?.maxTokens;
  if (configured === undefined || configured === null) return {};
  const contextLength =
    model.contextLength ?? model.defaultCompletionOptions?.contextLength;
  const fitted = fitCompiledRequest({
    model: model.model ?? "",
    provider: model.provider,
    configured,
    contextLength,
    promptTokens: promptTokens ?? 0,
    contextLengthUnknown:
      contextLength === undefined || promptTokens === undefined,
  });
  return { maxTokens: fitted.maxTokens, ceiling: fitted.ceiling };
}

/**
 * The request body with its `max_tokens` fitted, or with none when no cap is
 * configured (an `undefined` key is dropped, so the body says nothing).
 */
export function withFittedMaxTokens<T extends { max_tokens?: unknown }>(
  body: T,
  model: FitModel,
  promptTokens: number | undefined,
): T {
  const { maxTokens } = fitSentCap(model, promptTokens);
  if (maxTokens === undefined) delete body.max_tokens;
  else body.max_tokens = maxTokens;
  return body;
}
