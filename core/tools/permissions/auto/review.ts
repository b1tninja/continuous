import type { ILLM } from "../../..";
import { parseReviewerReply, ReviewResult } from "./parse";
import { buildReviewMessages, newNonce, ReviewPromptInput } from "./prompt";
import { promptText, type ReviewerPromptVariant } from "./promptV3";
import { REVIEWER_CACHE_OPTIONS } from "./reviewerCache";
import { tightenAllow } from "./tighten";

export const DEFAULT_REVIEW_TIMEOUT_MS = 15_000;

export interface ReviewOptions {
  timeoutMs?: number;
  /** Aborts the review, for example when the user stops the agent. */
  signal?: AbortSignal;
  /** No person to ask (CLI): an unusable reviewer refuses instead of asking. */
  headless?: boolean;
  nonce?: string;
  /** `modeModels.reviewer.reasoningEffort`: thinking on or off, and its budget. */
  reasoning?: ReviewerReasoning;
  /** `v3` selects the tightened prompt; absent or `default` is the shipped one. */
  promptVariant?: ReviewerPromptVariant;
  /**
   * Mark the system prompt for the provider's cache (Track U, U1). The caller
   * decides with `reviewerCacheHint`, which knows the model.
   */
  cacheHint?: boolean;
}

/** How much the reviewer may think before it answers. */
export interface ReviewerReasoning {
  reasoning: boolean;
  reasoningBudgetTokens?: number;
}

/** The verdict is short; thinking, when on, needs its budget on top. */
export const REVIEW_MAX_TOKENS = 300;

/** Completion options for one review: temperature 0, plus the reasoning setting. */
export function reviewCompletionOptions(
  reasoning?: ReviewerReasoning,
  cacheHint?: boolean,
): {
  temperature: number;
  maxTokens: number;
  reasoning?: boolean;
  reasoningBudgetTokens?: number;
  promptCaching?: boolean;
  promptCacheSystemOnly?: boolean;
} {
  const base = {
    temperature: 0,
    maxTokens: REVIEW_MAX_TOKENS,
    ...(cacheHint ? REVIEWER_CACHE_OPTIONS : {}),
  };
  if (!reasoning) return base;
  if (!reasoning.reasoning) return { ...base, reasoning: false };
  const budget = reasoning.reasoningBudgetTokens ?? 0;
  return {
    ...base,
    maxTokens: REVIEW_MAX_TOKENS + budget,
    reasoning: true,
    ...(budget > 0 ? { reasoningBudgetTokens: budget } : {}),
  };
}

export function unavailable(why: string, headless?: boolean): ReviewResult {
  return {
    decision: headless ? "deny" : "ask",
    category: "reviewer-unavailable",
    reason: headless
      ? `${why} No one is available to ask, so the call is refused.`
      : why,
  };
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) =>
        p && typeof p === "object" && "text" in p ? String(p.text) : "",
      )
      .join("");
  }
  return "";
}

/**
 * Ask the reviewer model about one call. Never throws: an error, a timeout or
 * an empty reply is "ask" (or "deny" with nobody to ask). Temperature 0.
 */
export async function reviewToolCall(
  llm: Pick<ILLM, "chat">,
  input: Omit<ReviewPromptInput, "nonce">,
  opts: ReviewOptions = {},
): Promise<ReviewResult> {
  const messages = buildReviewMessages({
    ...input,
    nonce: opts.nonce ?? newNonce(),
    systemPrompt: promptText(opts.promptVariant),
  });

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs ?? DEFAULT_REVIEW_TIMEOUT_MS);

  try {
    if (opts.signal?.aborted) controller.abort();
    const reply = await llm.chat(
      messages,
      controller.signal,
      reviewCompletionOptions(opts.reasoning, opts.cacheHint),
    );
    const text = messageText(reply?.content);
    if (!text.trim()) {
      return unavailable("The reviewer model returned nothing.", opts.headless);
    }
    const parsed = parseReviewerReply(text, {
      allowNeedsNone: opts.promptVariant === "v3",
    });
    // Fixed rules can only turn an allow into an ask
    return tightenAllow(parsed, {
      toolName: input.toolName,
      args: input.args,
      workspaceDirs: input.environment.workspaceDirs,
    });
  } catch (e) {
    const why = timedOut
      ? "The reviewer model did not answer in time."
      : `The reviewer model failed: ${e instanceof Error ? e.message : String(e)}.`;
    return unavailable(why, opts.headless);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
