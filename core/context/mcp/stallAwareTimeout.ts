/**
 * A timeout that does not count the time its own process was blocked.
 *
 * The extension host runs everything on one thread. When something there
 * blocks it (a long synchronous walk of a folder, a big token count), no
 * timer and no reply from a server is handled until it is done, and then Node
 * runs the expired timers first. A connection to a server that had already
 * answered then "timed out". A timer that fires late says how late: that much
 * of the budget was not the server's doing, so it is given back, a bounded
 * number of times. A timer that fires on time, as for a server that really is
 * silent, expires exactly as before.
 */

/** Later than this, the timer was held up and not merely a little slow. */
export const STALL_MIN_MS = 1_000;
/** How many times one timeout is lengthened; a host that stalls past this is told so. */
export const STALL_MAX_EXTENSIONS = 3;

export interface StallAwareTimeout {
  /** Stop it; nothing fires afterwards. */
  cancel(): void;
  /** How long the process was held up, in all, while this timeout ran. */
  stalledMs(): number;
}

export interface StallAwareTimeoutOptions {
  /** The budget, in ms. */
  ms: number;
  /** The budget ran out; `stalledMs` is how much of the wait was a stall. */
  onExpire: (info: { stalledMs: number }) => void;
  /** The timer fired late and was lengthened by `ms` (to log it). */
  onStall?: (info: { lateMs: number; stalledMs: number }) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export function stallAwareTimeout(
  options: StallAwareTimeoutOptions,
): StallAwareTimeout {
  const now = options.now ?? Date.now;
  const setTimer =
    options.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown);
  const clearTimer =
    options.clearTimer ??
    ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let stalled = 0;
  let extensions = 0;
  let done = false;
  let handle: unknown;

  const arm = (ms: number) => {
    const due = now() + ms;
    handle = setTimer(() => {
      if (done) return;
      const late = now() - due;
      if (late >= STALL_MIN_MS && extensions < STALL_MAX_EXTENSIONS) {
        extensions++;
        stalled += late;
        options.onStall?.({ lateMs: late, stalledMs: stalled });
        // The server could not be heard while the process was held up, so it
        // gets the lost time again, now that it can be
        arm(late);
        return;
      }
      stalled += Math.max(0, late);
      done = true;
      options.onExpire({ stalledMs: stalled });
    }, ms);
  };
  arm(options.ms);

  return {
    cancel() {
      done = true;
      clearTimer(handle);
    },
    stalledMs: () => stalled,
  };
}
