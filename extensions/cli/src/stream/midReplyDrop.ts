import { interruptedToolCallResult } from "core/util/truncatedJson.js";

import type { StreamedReasoning } from "./reasoning.js";

/**
 * A connection that closes in the middle of a reply (the retry layer's
 * message, util/exponentialBackoff.ts). The editor answers each tool call of
 * such a reply with `interruptedToolCallResult` and lets the model go on
 * (gui streamNormalInput.ts); `cn` does the same instead of throwing the
 * calls away, so the model learns why and the history has no unanswered call.
 */
const MID_REPLY_DROP = "in the middle of the response";

/** Whether this error is the connection closing mid-reply, and nothing else. */
export function isMidReplyDrop(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name !== "AbortError" &&
    error.name !== "StreamStalledError" &&
    error.message.includes(MID_REPLY_DROP)
  );
}

/** One recovery per turn, so a flaky connection cannot loop. */
export interface MidReplyDropState {
  recovered: boolean;
}

export function newMidReplyDropState(): MidReplyDropState {
  return { recovered: false };
}

/** The parts of a streamed tool call that the recovery reads or sets. */
export interface PartialToolCall {
  name: string;
  argumentsStr: string;
  arguments: unknown;
  unparsedArguments?: string;
}

/**
 * Marks every call of the interrupted reply as answered-not-run, and returns
 * the ones that have a name. A call whose arguments were still arriving must
 * never run. A call that had arrived whole is refused too, as the editor
 * does: the reply it belonged to is incomplete, and the model decides again
 * with the interruption in view. The arguments are reset to `{}` and the
 * text received stays on `argumentsStr`, as for any call that did not parse.
 */
export function interruptToolCalls<T extends PartialToolCall>(
  calls: Iterable<T>,
): T[] {
  const named: T[] = [];
  for (const call of calls) {
    if (!call.name) continue;
    call.arguments = {};
    call.unparsedArguments = interruptedToolCallResult(call.name);
    named.push(call);
  }
  return named;
}

/** The line for the person, or for whoever watches a headless run. */
export function midReplyDropNotice(kept: number): string {
  const calls = kept === 1 ? "1 tool call" : `${kept} tool calls`;
  return `The connection closed in the middle of the reply. ${calls} from it ${kept === 1 ? "was" : "were"} not run; the model was told why, and goes on from there.`;
}

/** What a reply that ended this way hands back to the turn. */
export interface MidReplyDropResult<T extends PartialToolCall> {
  content: string;
  finalContent: string;
  toolCalls: T[];
  shouldContinue: boolean;
  usage?: any;
  reasoning?: StreamedReasoning;
}

interface DropNoticeSinks {
  onStatusMessage?: (message: string) => void;
}

/**
 * The reply to carry on with after a mid-reply drop, or the error thrown when
 * this is not a case to recover: any other failure, a second drop in the same
 * turn, no recovery state (a compaction), or a reply with no tool call (what
 * arrived as text was already shown, and a half-finished answer must not pass
 * for a finished one).
 */
export function recoverMidReplyDrop<T extends PartialToolCall>(
  error: unknown,
  partial: {
    content: string;
    toolCalls: Iterable<T>;
    usage?: any;
    reasoning?: StreamedReasoning;
  },
  state: MidReplyDropState | undefined,
  sinks: DropNoticeSinks | undefined,
  print: (line: string) => void = (line) => console.error(line),
): MidReplyDropResult<T> {
  if (!state || state.recovered || !isMidReplyDrop(error)) throw error;
  const toolCalls = interruptToolCalls(partial.toolCalls);
  if (toolCalls.length === 0) throw error;
  state.recovered = true;
  const notice = midReplyDropNotice(toolCalls.length);
  if (sinks?.onStatusMessage) sinks.onStatusMessage(notice);
  else print(notice);
  return {
    content: partial.content,
    finalContent: partial.content,
    toolCalls,
    shouldContinue: true,
    usage: partial.usage,
    reasoning: partial.reasoning,
  };
}
