import { isLocalApiBase } from "core/llm/localServers.js";
import {
  describeSilence,
  isStreamStalled,
  nextWithDeadline,
  stallLimitMs,
} from "core/llm/streamDeadline.js";

import { logger } from "../util/logger.js";

/**
 * The deadline on the model's stream in `cn`. A connection that stays open
 * and sends nothing used to leave the turn waiting until the HTTP layer gave
 * up hours later. The stream is now read through core's `nextWithDeadline`
 * with the editor's limits (core/llm/streamDeadline.ts): 10 minutes of
 * silence before the first chunk and 2 minutes between chunks, or 30 and 5
 * minutes for a server on this machine or the local network.
 *
 * `CONTINUE_STREAM_STALL_SECONDS` changes it. `0` (or off, false, no) turns
 * the deadline off. A positive number is the silence allowed between chunks,
 * in seconds, for every model; before the first chunk the model gets
 * STALL_FIRST_CHUNK_FACTOR times that. Anything else leaves the defaults.
 */
export const STREAM_STALL_ENV = "CONTINUE_STREAM_STALL_SECONDS";

/** With the variable set, the first chunk may take this many times longer. */
export const STALL_FIRST_CHUNK_FACTOR = 5;

/** Providers whose default address is this machine, as the editor lists them. */
const LOCAL_BY_DEFAULT = new Set([
  "llama.cpp",
  "llamafile",
  "lmstudio",
  "ollama",
  "lemonade",
]);

/** The fields of a model that say where it runs. */
export interface StallModel {
  provider?: string;
  apiBase?: string;
}

/**
 * Whether the model is on a server the person runs, which may be loading the
 * model: its address is on this machine or the local network, or it has no
 * address and the provider's default is this machine.
 */
export function modelIsLocal(model: StallModel): boolean {
  if (model.apiBase) return isLocalApiBase(model.apiBase);
  return LOCAL_BY_DEFAULT.has(model.provider?.toLowerCase() ?? "");
}

/** What the variable says: nothing usable, off, or a number of seconds. */
export function stallSecondsSetting(
  env: NodeJS.ProcessEnv = process.env,
): "default" | "off" | number {
  const v = env[STREAM_STALL_ENV]?.trim().toLowerCase();
  if (!v) return "default";
  if (v === "off" || v === "false" || v === "no") return "off";
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return "default";
  return n === 0 ? "off" : n;
}

/** How long this stream may be silent; Infinity when the deadline is off. */
export function streamStallLimitMs(
  options: { sawChunk: boolean; local: boolean },
  env: NodeJS.ProcessEnv = process.env,
): number {
  const setting = stallSecondsSetting(env);
  if (setting === "off") return Infinity;
  if (setting === "default") return stallLimitMs(options);
  const ms = setting * 1000;
  return options.sawChunk ? ms : ms * STALL_FIRST_CHUNK_FACTOR;
}

/**
 * The sentence the person reads when a stream was ended for silence. It
 * avoids the words the backoff wrapper retries on ("aborted", "overloaded").
 */
export function stallMessage(stall: {
  silentMs: number;
  sawChunk: boolean;
}): string {
  const silence = describeSilence(stall.silentMs);
  return stall.sawChunk
    ? `The model stopped sending its reply and was silent for ${silence}, so the request was ended. What arrived is shown above and is not part of the conversation; send "continue" to ask again.`
    : `The model sent nothing for ${silence}, so the request was ended. Your message is kept; send "continue" to ask again.`;
}

/**
 * The stream's chunks, read with the deadline. On a stall `onStall` is called
 * (it ends the request) and core's StreamStalledError is thrown. The error is
 * thrown here, outside the backoff wrapper, and the request is already ended
 * by then, so a stall is never retried.
 */
export async function* withStallDeadline<T>(
  stream: AsyncIterable<T>,
  options: {
    local: boolean;
    onStall: () => void;
    env?: NodeJS.ProcessEnv;
  },
): AsyncGenerator<T> {
  const iterator = stream[Symbol.asyncIterator]();
  let sawChunk = false;
  let stalled = false;
  try {
    for (;;) {
      const next = await nextWithDeadline(
        () => iterator.next(),
        streamStallLimitMs({ sawChunk, local: options.local }, options.env),
        sawChunk,
        options.onStall,
      );
      if (next.done) return;
      sawChunk = true;
      yield next.value;
    }
  } catch (error) {
    stalled = isStreamStalled(error);
    throw error;
  } finally {
    // Close the stream when the reader stops early. After a stall its read is
    // still waiting, and the close waits behind it, so it is not awaited.
    const closing = Promise.resolve(iterator.return?.()).catch(() => undefined);
    if (!stalled) await closing;
  }
}

/** Throws the failure of a stalled stream; does nothing for any other error. */
export function throwIfStalled(error: unknown): void {
  const failure = stallFailure(error);
  if (failure) throw failure;
}

/**
 * The error a stalled stream becomes, or undefined for any other error. It is
 * thrown, not turned into a clean finish: the request was ended by `cn`, so
 * every caller (the terminal, headless runs, `cn serve`, Loop workers, a
 * compaction) must see that it failed and why, and not take a silent partial
 * reply for an answer. The message is the one sentence the person reads.
 */
export function stallFailure(error: unknown): Error | undefined {
  if (!isStreamStalled(error)) return undefined;
  logger.warn("Model stream ended for silence", {
    silentMs: error.silentMs,
    sawChunk: error.sawChunk,
  });
  const failure = Object.assign(new Error(stallMessage(error)), {
    silentMs: error.silentMs,
    sawChunk: error.sawChunk,
  });
  failure.name = "StreamStalledError";
  return failure;
}

/** What is known of a stall; empty when the error did not carry it. */
export interface StallFacts {
  silentMs?: number;
  sawChunk?: boolean;
}

/**
 * The stall a turn failed with, or undefined for any other error. Callers of
 * a turn see stallFailure's error, which core's isStreamStalled does not
 * know, so it is told by its name.
 */
export function stallOf(error: unknown): StallFacts | undefined {
  if (!(error instanceof Error) || error.name !== "StreamStalledError") {
    return undefined;
  }
  const { silentMs, sawChunk } = error as Error & StallFacts;
  return typeof silentMs === "number"
    ? { silentMs, sawChunk: sawChunk === true }
    : {};
}
