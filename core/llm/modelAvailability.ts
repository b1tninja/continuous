/**
 * Which models are not answering, for the requests nobody asked for by hand:
 * Tab autocomplete and Next Edit send one at every pause in typing, so a
 * server that is down would be called without end. After a failure the model
 * is left alone for a while, longer each time, until a request succeeds.
 */
import { connectionFailureKind } from "./localServerError.js";

/** How long a model is left alone after the 1st, 2nd, ... failure in a row. */
export const RETRY_DELAYS_MS = [
  5_000, 15_000, 30_000, 60_000, 120_000, 300_000,
];

// The server (or the proxy in front of it) answered, but has no such model or
// cannot serve it now
const UNAVAILABLE_STATUSES = [404, 502, 503, 504];

export interface AvailabilityTarget {
  providerName?: string;
  apiBase?: string;
  model: string;
  title?: string;
}

export interface ModelAvailabilityEvent {
  /** "retrying": someone asked to try again now, so the pause is dropped. */
  type: "unavailable" | "recovered" | "retrying";
  target: AvailabilityTarget;
  /** The error of an "unavailable" event. */
  reason?: string;
  /** True for the first failure since the model last answered. */
  first?: boolean;
}

export function isUnavailableError(error: unknown): boolean {
  if (connectionFailureKind(error)) return true;
  const e = error as { status?: unknown; message?: unknown } | undefined;
  if (typeof e?.status === "number") {
    return UNAVAILABLE_STATUSES.includes(e.status);
  }
  const status =
    typeof e?.message === "string"
      ? /^HTTP (\d{3})\b/.exec(e.message)?.[1]
      : undefined;
  return UNAVAILABLE_STATUSES.includes(Number(status));
}

function keyOf(target: AvailabilityTarget): string {
  return [target.providerName, target.apiBase, target.model].join("|");
}

export class ModelAvailability {
  private down = new Map<string, { failures: number; retryAt: number }>();
  private listeners = new Set<(event: ModelAvailabilityEvent) => void>();

  constructor(private readonly now: () => number = Date.now) {}

  /** The model failed and has not answered since. */
  isUnavailable(target: AvailabilityTarget): boolean {
    return this.down.has(keyOf(target));
  }

  /** True while no background request should be sent to the model. */
  isPaused(target: AvailabilityTarget): boolean {
    const state = this.down.get(keyOf(target));
    return !!state && this.now() < state.retryAt;
  }

  failed(target: AvailabilityTarget, error: unknown): void {
    if (!isUnavailableError(error)) return;
    const key = keyOf(target);
    const state = this.down.get(key);
    // Requests that were already on their way when the first one failed do
    // not lengthen the pause
    if (state && this.now() < state.retryAt) return;
    const failures = (state?.failures ?? 0) + 1;
    const delay =
      RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1];
    this.down.set(key, { failures, retryAt: this.now() + delay });
    this.emit({
      type: "unavailable",
      target,
      reason: error instanceof Error ? error.message : String(error),
      first: failures === 1,
    });
  }

  succeeded(target: AvailabilityTarget): void {
    if (this.down.delete(keyOf(target))) {
      this.emit({ type: "recovered", target });
    }
  }

  retryNow(target: AvailabilityTarget): void {
    if (this.down.delete(keyOf(target))) {
      this.emit({ type: "retrying", target });
    }
  }

  subscribe(listener: (event: ModelAvailabilityEvent) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private emit(event: ModelAvailabilityEvent) {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

export const modelAvailability = new ModelAvailability();
