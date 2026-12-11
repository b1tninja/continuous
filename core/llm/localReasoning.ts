import type { RequestOptions } from "@continuedev/config-types";
import type { ChatCompletionCreateParams } from "openai/resources/index";

import type { CompletionOptions } from "../index.js";

import {
  isLocalApiBase,
  isStrataServer,
  localServerCapabilities,
  STRATA_REASONING_EFFORTS,
} from "./localServers.js";
import { reasoningEffortFromOptions } from "./reasoningEffort.js";

type FetchFn = typeof fetch;

/**
 * Effort names from least to most thinking. A server's list is matched
 * against this order to find the nearest level it takes.
 */
const EFFORT_ORDER = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/**
 * The `reasoning_effort` levels the local server at this address takes: the
 * list in its `/props` (`chat_template_caps.reasoning_effort_levels`, or
 * Basalt's), else Strata's documented levels when `/v1/status` names Strata.
 * Undefined for a cloud address and for a server that says neither, which
 * is then sent no `reasoning_effort`.
 */
export async function localReasoningEfforts(
  apiBase: string | undefined,
  apiKey?: string,
  fetchFn: FetchFn = fetch,
  requestOptions?: RequestOptions,
): Promise<string[] | undefined> {
  if (!apiBase || !isLocalApiBase(apiBase)) return undefined;
  const caps = await localServerCapabilities(
    apiBase,
    apiKey,
    fetchFn,
    requestOptions,
  );
  if (caps.reasoningEfforts?.length) return caps.reasoningEfforts;
  return (await isStrataServer(apiBase, fetchFn))
    ? STRATA_REASONING_EFFORTS
    : undefined;
}

/**
 * The level to send for `effort` to a server that takes `levels`: the same
 * name when it is listed, else the nearest listed level (the lower one on a
 * tie). An effort that asks for thinking never becomes `none`, and `none` is
 * sent only when the server lists it.
 */
export function effortForServer(
  effort: string,
  levels: readonly string[],
): string | undefined {
  if (levels.includes(effort)) return effort;
  if (effort === "none") return undefined;
  const want = EFFORT_ORDER.indexOf(effort);
  if (want === -1) return undefined;
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const level of levels) {
    const at = EFFORT_ORDER.indexOf(level);
    if (at <= 0) continue;
    const distance = Math.abs(at - want);
    if (distance < bestDistance) {
      best = level;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The body with the request's thinking effort as `reasoning_effort`, for a
 * local server that takes one (Strata, or a llama.cpp template that lists its
 * levels). The Thinking menu and the reasoning toggle set
 * `options.reasoning` and its budget; without this, a local server was told
 * only "off" (`enable_thinking: false`) and every other level sent nothing.
 * Unchanged when the request says nothing about reasoning, when the body or
 * the model's `extraBodyProperties` already carry a `reasoning_effort` (a
 * catalog variant's wins), and for every address that is not local, so a
 * hosted provider is sent exactly what it was before.
 */
export async function withLocalReasoningEffort<
  T extends ChatCompletionCreateParams,
>(
  body: T,
  options: Pick<CompletionOptions, "reasoning" | "reasoningBudgetTokens">,
  server: {
    apiBase?: string;
    apiKey?: string;
    requestOptions?: RequestOptions;
    fetchFn?: FetchFn;
  },
): Promise<T> {
  const effort = reasoningEffortFromOptions(options);
  if (!effort || !server.apiBase || !isLocalApiBase(server.apiBase)) {
    return body;
  }
  if (
    (body.reasoning_effort !== undefined && body.reasoning_effort !== null) ||
    server.requestOptions?.extraBodyProperties?.reasoning_effort !== undefined
  ) {
    return body;
  }
  const levels = await localReasoningEfforts(
    server.apiBase,
    server.apiKey,
    server.fetchFn ?? fetch,
    server.requestOptions,
  );
  const level = levels ? effortForServer(effort, levels) : undefined;
  if (!level) return body;
  // Not every level is in the SDK's type (Basalt's "max")
  return { ...body, reasoning_effort: level } as T;
}
