import { DEFAULT_MAX_TOKENS } from "./constants.js";
import { isLocalApiBase } from "./localServers.js";

/**
 * The most a local model is asked to generate in one reply when nothing
 * configures it. Large enough for the biggest tool calls seen in practice, and
 * still an end to a model that has started repeating itself.
 */
export const LOCAL_MAX_OUTPUT_TOKENS = 131_072;

/**
 * The output limit for a request to a local server, when the model does not
 * set one: whatever room the context has left, up to the ceiling. Cutting a
 * tool call off is expensive (a truncated file edit), and asking for more room
 * costs a local server nothing: pruning reserves a fixed small amount for the
 * reply, so this does not take space from the conversation.
 *
 * Returns undefined when the default should stand: a hosted provider, which
 * can reject a value above its own limit; a limit the person configured
 * (the 4096 default is treated as not configured); or a model whose server
 * decides for itself (`maxTokensSource: "none"`), which is sent no limit.
 */
export function localOutputLimit(input: {
  apiBase?: string;
  maxTokens?: number;
  outputTokensAvailable?: number;
  /** `ModelDescription.maxTokensSource`. */
  maxTokensSource?: string;
}): number | undefined {
  const { apiBase, maxTokens, outputTokensAvailable } = input;
  if (input.maxTokensSource === "none" && maxTokens === undefined) {
    return undefined;
  }
  if (!apiBase || !isLocalApiBase(apiBase)) return undefined;
  if (maxTokens !== undefined && maxTokens !== DEFAULT_MAX_TOKENS) {
    return undefined;
  }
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
 * A configured limit stands. A local server with none is sent no limit at all,
 * so the hosted default must not stand in for one: it comes from the window
 * the person set, a quarter of it, up to the local ceiling.
 */
export function runawayOutputLimit(input: {
  apiBase?: string;
  maxTokens?: number;
  contextLength?: number;
}): number {
  const { apiBase, maxTokens, contextLength } = input;
  const configured =
    maxTokens !== undefined && maxTokens !== DEFAULT_MAX_TOKENS;
  if (configured || !apiBase || !isLocalApiBase(apiBase)) {
    return maxTokens ?? DEFAULT_MAX_TOKENS;
  }
  return Math.max(
    DEFAULT_MAX_TOKENS,
    Math.min(Math.floor((contextLength ?? 0) / 4), LOCAL_MAX_OUTPUT_TOKENS),
  );
}
