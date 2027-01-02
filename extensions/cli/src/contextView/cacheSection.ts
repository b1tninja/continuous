import {
  commonPrefixLength,
  firstChangedVsPrev,
  type PromptSegment,
  regionRank,
} from "core/llm/promptSegments.js";

import { MODEL_CHANGED_CAUSE, requestChangeCause } from "../util/cacheMiss.js";

import { type CapturedRequest, messagePrints } from "./lastRequest.js";

/** How much of the last request was the same as the one before it. */
export interface ContextCache {
  /** Tokens from the start that matched the previous request. */
  prefixTokens: number;
  /** Tokens after that. */
  changedTokens: number;
  /** The first segment that differs: a manifest id, or "history". */
  firstChanged?: string;
  /** Why, when known. */
  cause?: string;
  /** What the provider reported for the last request. */
  readTokens?: number;
  writeTokens?: number;
}

const head = (segments: readonly PromptSegment[]) =>
  segments.filter((s) => regionRank(s.region) <= regionRank("first-user"));

// The environment block is inside the first message, which is counted below
const sum = (xs: readonly PromptSegment[]) =>
  xs.reduce((n, s) => n + (s.region === "first-user" ? 0 : s.tokens), 0);

const tokensOfChars = (chars: number) => Math.ceil(chars / 4);

/**
 * The shared start of two requests, in the order a provider reads them:
 * tools, system message, messages. Sizes are the manifest's estimates,
 * scaled to the provider's count of the last request when there is one.
 */
export function cacheSection(
  request: CapturedRequest,
): ContextCache | undefined {
  const before = request.previous;
  if (!before) return undefined;
  const a = head(request.segments);
  const b = head(before.segments);
  const now = messagePrints(request.messages);
  const then = messagePrints(before.messages);
  const body = tokensOfChars(now.reduce((n, m) => n + m.chars, 0));
  const total =
    sum(a) + body + tokensOfChars(request.taskListBlock?.length ?? 0);

  const cause = requestChangeCause(before, request);
  const changedHead = firstChangedVsPrev(request.segments, before.segments);
  let prefix = 0;
  let firstChanged: string | undefined;
  // Another model has a cache of its own: nothing is shared
  const sameModel = cause !== MODEL_CHANGED_CAUSE;
  if (sameModel && changedHead !== "none") {
    prefix = sum(a.slice(0, commonPrefixLength(a, b)));
    firstChanged = changedHead;
  } else if (sameModel) {
    let i = 0;
    while (i < now.length && i < then.length && now[i].hash === then[i].hash) {
      i++;
    }
    prefix =
      sum(a) + tokensOfChars(now.slice(0, i).reduce((n, m) => n + m.chars, 0));
    if (i < then.length) firstChanged = "history";
  }

  const usage = request.usage;
  const scale = usage && total > 0 ? usage.inputTokens / total : 1;
  const all = usage ? usage.inputTokens : total;
  const prefixTokens = Math.min(all, Math.round(prefix * scale));
  return {
    prefixTokens,
    changedTokens: all - prefixTokens,
    ...(firstChanged && { firstChanged }),
    ...(cause && { cause }),
    ...(usage && {
      readTokens: usage.readTokens,
      writeTokens: usage.writeTokens,
    }),
  };
}
