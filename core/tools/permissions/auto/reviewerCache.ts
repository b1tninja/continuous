import { promptCacheRule } from "@continuedev/llm-info";

import { countTokens } from "../../../llm/countTokens";

/**
 * Whether the reviewer's system prompt gets a cache point (Track U, U1 arm B).
 *
 * Only the system prompt is marked: it is the one part of a review request that
 * is identical from call to call (the user message carries a per-call nonce and
 * a sliding history window). The decision reads the shared prompt cache table,
 * so a model the table does not list, or that takes no cache point in the
 * system prompt, gets no hint.
 */

/** Providers whose request builders honour the system-only hint. */
const HINT_PROVIDERS = new Set(["anthropic", "bedrock"]);

export interface ReviewerCacheInput {
  model: string | undefined;
  providerName: string | undefined;
  /** Tokens in the reviewer's system prompt (see `reviewerPromptTokens`). */
  systemPromptTokens: number;
  /** The model entry's own `promptCaching`; any value (even false) is the person's choice. */
  configuredPromptCaching: boolean | undefined;
  /** The model entry's `cacheBehavior`, set at all means the person chose. */
  configuredCacheBehavior: unknown;
}

/** Why a review request does or does not carry the hint, for tests and the audit. */
export type ReviewerCacheDecision =
  | { hint: true; minTokens: number }
  | {
      hint: false;
      reason:
        | "no-model"
        | "provider"
        | "family"
        | "no-minimum"
        | "below-minimum"
        | "configured";
    };

export function reviewerCacheDecision(
  input: ReviewerCacheInput,
): ReviewerCacheDecision {
  const { model, providerName } = input;
  if (!model || !providerName) return { hint: false, reason: "no-model" };
  if (
    input.configuredPromptCaching !== undefined ||
    input.configuredCacheBehavior !== undefined
  ) {
    return { hint: false, reason: "configured" };
  }
  const provider = providerName.toLowerCase();
  if (!HINT_PROVIDERS.has(provider)) return { hint: false, reason: "provider" };
  const rule = promptCacheRule(model, provider);
  if (!rule?.fields?.system) return { hint: false, reason: "family" };
  // A model with no stated minimum is not claimed: the prompt might be under it
  if (rule.minTokens === undefined)
    return { hint: false, reason: "no-minimum" };
  if (input.systemPromptTokens < rule.minTokens) {
    return { hint: false, reason: "below-minimum" };
  }
  return { hint: true, minTokens: rule.minTokens };
}

/** What `reviewToolCall` adds to the completion options when the hint is on. */
export const REVIEWER_CACHE_OPTIONS = {
  promptCaching: true,
  promptCacheSystemOnly: true,
} as const;

/**
 * Tokens in a prompt, counted conservatively: the smaller of two tokenizers,
 * neither of which is a vendor's own, so the figure is a lower bound used to
 * decide whether a prompt surely clears a minimum.
 */
export function reviewerPromptTokens(text: string): number {
  return Math.min(countTokens(text, "gpt-4"), countTokens(text, "llama2"));
}

const tokenMemo = new Map<string, number>();

/** The reviewer model fields the decision reads, all optional (a test double has none). */
export interface ReviewerModelLike {
  model?: string;
  providerName?: string;
  completionOptions?: { promptCaching?: boolean };
  cacheBehavior?: unknown;
}

/** Whether a review sent to `llm` with this system prompt carries the cache hint. */
export function reviewerCacheHint(
  client: object | undefined,
  systemPrompt: string,
): boolean {
  if (!client) return false;
  // Callers hold a `Pick<ILLM, "chat">`; the model fields are read if present
  const llm = client as ReviewerModelLike;
  let tokens = tokenMemo.get(systemPrompt);
  if (tokens === undefined) {
    tokens = reviewerPromptTokens(systemPrompt);
    tokenMemo.set(systemPrompt, tokens);
  }
  return reviewerCacheDecision({
    model: llm.model,
    providerName: llm.providerName,
    systemPromptTokens: tokens,
    configuredPromptCaching: llm.completionOptions?.promptCaching,
    configuredCacheBehavior: llm.cacheBehavior,
  }).hint;
}
