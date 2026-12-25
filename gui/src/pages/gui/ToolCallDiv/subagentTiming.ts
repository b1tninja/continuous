import { formatElapsed } from "../../../util/formatElapsed";

/** After this long with nothing new, the card says the run has gone quiet. */
export const QUIET_HINT_MS = 120_000;

export interface SubagentTimingInput {
  live: boolean;
  startedAt?: number;
  endedAt?: number;
  /** When the run last reported something; unknown for a saved run */
  lastActivityAt?: number;
  now: number;
}

/**
 * A run's time: how long it took or has been running, and while it runs how
 * long since it last reported something. Parts that are not known are left
 * out rather than guessed.
 */
export function subagentTimingText(input: SubagentTimingInput): {
  run?: string;
  /** "last activity 3 s ago": the whole sentence, for a tooltip */
  last?: string;
  /** "3 s": the span alone, for the narrow column beside the timestamp */
  lastAgo?: string;
  /** Nothing new for QUIET_HINT_MS */
  quiet?: boolean;
  hint?: string;
} {
  const { live, startedAt, endedAt, lastActivityAt, now } = input;
  const out: {
    run?: string;
    last?: string;
    lastAgo?: string;
    quiet?: boolean;
    hint?: string;
  } = {};
  if (startedAt !== undefined) {
    const end = live ? now : endedAt;
    if (end !== undefined) out.run = formatElapsed(end - startedAt);
  }
  if (live && lastActivityAt !== undefined) {
    const quiet = Math.max(0, now - lastActivityAt);
    out.lastAgo = formatElapsed(quiet);
    out.last = `last activity ${out.lastAgo} ago`;
    if (quiet >= QUIET_HINT_MS) {
      out.quiet = true;
      out.hint =
        "Nothing new for a while. A long model call or command can be quiet; Stop ends this run if it is stuck.";
    }
  }
  return out;
}
