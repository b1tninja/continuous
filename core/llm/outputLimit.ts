import { DEFAULT_MAX_TOKENS } from "./constants.js";
import { isLocalApiBase } from "./localServers.js";

/**
 * The most a local model is asked to generate in one reply when nothing
 * configures it. Large enough for the biggest tool calls seen in practice, and
 * still an end to a model that has started repeating itself.
 */
export const LOCAL_MAX_OUTPUT_TOKENS = 131_072;

/**
 * True when `maxTokens` is a limit someone chose: the person's config, the
 * provider's published cap or the provider class's own default. The 4,096
 * `fallback` and a missing value (`none`: the server decides) are not. With
 * no source to go by, a value that is present counts as chosen, so a
 * configured 4,096 is respected like any other number.
 */
export function isChosenMaxTokens(
  maxTokens: number | undefined,
  maxTokensSource: string | undefined,
): maxTokens is number {
  return (
    maxTokens !== undefined &&
    maxTokensSource !== "fallback" &&
    maxTokensSource !== "none"
  );
}

/**
 * How much of the window a reply may take when no limit is sent: a quarter of
 * the window, up to the local ceiling. A figure for a reply the server sizes
 * itself (the pruning reserve, the apply step's runaway check), never sent.
 * With no window known, the ceiling.
 */
export function unsentOutputAllowance(contextLength?: number): number {
  if (!contextLength || contextLength <= 0) return LOCAL_MAX_OUTPUT_TOKENS;
  return Math.max(
    1,
    Math.min(Math.floor(contextLength / 4), LOCAL_MAX_OUTPUT_TOKENS),
  );
}

/**
 * The output limit for a request to a local server, when the model does not
 * set one: whatever room the context has left, up to the ceiling. Cutting a
 * tool call off is expensive (a truncated file edit), and asking for more room
 * costs a local server nothing: pruning reserves a fixed small amount for the
 * reply, so this does not take space from the conversation.
 *
 * Returns undefined when the default should stand: a hosted provider, which
 * can reject a value above its own limit; a limit someone chose
 * (`isChosenMaxTokens`); or a model whose server decides for itself
 * (`maxTokensSource: "none"`), which is sent no limit.
 */
export function localOutputLimit(input: {
  apiBase?: string;
  maxTokens?: number;
  outputTokensAvailable?: number;
  /** Where `maxTokens` came from: `ModelDescription.maxTokensSource`. */
  maxTokensSource?: string;
}): number | undefined {
  const { apiBase, maxTokens, outputTokensAvailable } = input;
  if (input.maxTokensSource === "none" && maxTokens === undefined) {
    return undefined;
  }
  if (!apiBase || !isLocalApiBase(apiBase)) return undefined;
  if (isChosenMaxTokens(maxTokens, input.maxTokensSource)) return undefined;
  if (!outputTokensAvailable) return undefined;
  return Math.max(
    DEFAULT_MAX_TOKENS,
    Math.min(Math.floor(outputTokensAvailable), LOCAL_MAX_OUTPUT_TOKENS),
  );
}

/**
 * The point at which a reply that is being collected here (an edit's apply
 * step) is taken to have run away. It is not a limit sent to the server.
 *
 * A chosen limit stands. A local server with none is sent no limit at all,
 * so the hosted default must not stand in for one: it comes from the window,
 * a quarter of it, up to the local ceiling.
 */
export function runawayOutputLimit(input: {
  apiBase?: string;
  maxTokens?: number;
  contextLength?: number;
  /** Where `maxTokens` came from: `ILLM.maxTokensSource`. */
  maxTokensSource?: string;
}): number {
  const { apiBase, maxTokens, contextLength } = input;
  if (
    isChosenMaxTokens(maxTokens, input.maxTokensSource) ||
    !apiBase ||
    !isLocalApiBase(apiBase)
  ) {
    return maxTokens ?? DEFAULT_MAX_TOKENS;
  }
  return Math.max(
    DEFAULT_MAX_TOKENS,
    Math.min(Math.floor((contextLength ?? 0) / 4), LOCAL_MAX_OUTPUT_TOKENS),
  );
}
