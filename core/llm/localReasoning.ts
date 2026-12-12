import type { RequestOptions } from "@continuedev/config-types";

import {
  isLocalApiBase,
  isStrataServer,
  localServerCapabilities,
  STRATA_REASONING_EFFORTS,
} from "./localServers.js";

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
