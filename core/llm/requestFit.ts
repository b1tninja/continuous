import { findLlmInfo } from "@continuedev/llm-info";
import { correctedContextLength } from "./contextOverflow.js";
import { countingSafetyBuffer } from "./contextThresholds.js";
import { isLocalApiBase } from "./localServers.js";
import { unsentOutputAllowance } from "./outputLimit.js";

/**
 * The output cap a request can actually send.
 *
 * A configured `maxTokens` is what the person asked for. Two limits still
 * bind, or the provider rejects the request and the turn stops:
 *
 * - the model's published output cap (Claude 4.5 is 64,000; asking for
 *   128,000 is a 400 before any text);
 * - the room left in the context window after the prompt. Pruning only
 *   reserves 10% of the window, so a prompt that has not yet been compacted
 *   can still be too big to sit beside the full reply cap.
 *
 * `maxTokens` is the configured cap lowered to that ceiling. `ceiling` is
 * what a thinking-budget raise may not pass: a small configured cap can still
 * be raised, up to the model and the room.
 *
 * This file does not tokenize. The webview can use it. Tokenizing lives in
 * countTokens.ts, and loading that in the webview takes the chat input down.
 */
export interface RequestBudget {
  maxTokens: number;
  ceiling: number;
}

export function fitRequestMaxTokens(input: {
  configured: number;
  /** The model's published output cap, when one is known. */
  modelMax?: number;
  /** The context window the request is compiled against. */
  window?: number;
  /** Tokens in the prompt that will be sent. */
  promptTokens?: number;
  /**
   * The window is a stand-in (nobody published or reported one), not a
   * limit: the room check is skipped, so a guess never shortens a reply.
   * The provider's own refusal is then what teaches the real limit.
   */
  windowIsStandIn?: boolean;
}): RequestBudget {
  let ceiling = Number.POSITIVE_INFINITY;
  if (input.modelMax !== undefined && input.modelMax > 0) {
    ceiling = Math.min(ceiling, input.modelMax);
  }
  if (
    !input.windowIsStandIn &&
    input.window !== undefined &&
    input.window > 0 &&
    input.promptTokens !== undefined
  ) {
    const room =
      input.window - input.promptTokens - countingSafetyBuffer(input.window);
    ceiling = Math.min(ceiling, Math.max(0, room));
  }
  // Whole tokens: the room is a fraction when the window or the prompt
  // estimate is, and Bedrock Mantle refuses `max_tokens: 3554.64`.
  if (!Number.isFinite(ceiling)) {
    const whole = Math.floor(input.configured);
    return { maxTokens: whole, ceiling: whole };
  }
  ceiling = Math.floor(ceiling);
  return {
    maxTokens: Math.max(0, Math.floor(Math.min(input.configured, ceiling))),
    ceiling,
  };
}

/**
 * Providers whose stand-in window is the `num_ctx` the request really names,
 * so it is a limit: Ollama (`_numCtxToSend` in llms/Ollama.ts) and every
 * class that extends it without changing that. Msty.ts is one. A new class
 * that extends Ollama under its own provider name belongs here; the list is
 * names because the webview calls `windowIsStandIn` with strings only.
 */
export const SENDS_WINDOW_AS_NUM_CTX: readonly string[] = ["ollama", "msty"];

/**
 * Whether a model's window is a stand-in: nobody configured, published or
 * reported one. Ollama's stand-in is the `num_ctx` it really sends, so it
 * counts as a limit.
 */
export function windowIsStandIn(
  contextLengthSource: string | undefined,
  provider: string | undefined,
): boolean {
  return (
    contextLengthSource === "unknown" &&
    !(provider !== undefined && SENDS_WINDOW_AS_NUM_CTX.includes(provider))
  );
}

/**
 * Fit a cap when the prompt has already been counted. Does not tokenize, so
 * the webview can call it. `promptTokens` 0 skips the room check and applies
 * only the model's published cap.
 */
export function fitCompiledRequest(input: {
  model: string;
  provider?: string;
  configured?: number;
  contextLength?: number;
  promptTokens: number;
  /** The window is a stand-in (`contextLengthSource` is "unknown"). */
  contextLengthUnknown?: boolean;
  /**
   * The model's address. A local server's cap is its own: a hosted model's
   * published cap that its name happens to match does not bind it.
   */
  apiBase?: string;
}): RequestBudget & { asked: number; promptTokens: number } {
  // No cap configured: the server sizes the reply, so what it may take of
  // the window stands in, never the hosted 4,096 default
  const asked = input.configured ?? unsentOutputAllowance(input.contextLength);
  const info =
    input.apiBase && isLocalApiBase(input.apiBase)
      ? undefined
      : findLlmInfo(input.model, input.provider);
  const budget = fitRequestMaxTokens({
    configured: asked,
    modelMax: info?.maxCompletionTokens,
    window: correctedContextLength(input.contextLength, input.model),
    promptTokens: input.promptTokens,
    windowIsStandIn: input.contextLengthUnknown,
  });
  return { ...budget, asked, promptTokens: input.promptTokens };
}
