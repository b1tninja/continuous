import { CompletionOptions } from "../index.js";

/** The reasoning the request asked for, as the prompt log records it; nothing when it set none. */
export function reasoningLogFields(
  options: Pick<CompletionOptions, "reasoning" | "reasoningBudgetTokens">,
) {
  if (options.reasoning === undefined) return {};
  return {
    reasoning: {
      enabled: options.reasoning,
      ...(options.reasoningBudgetTokens !== undefined && {
        budgetTokens: options.reasoningBudgetTokens,
      }),
    },
  };
}
