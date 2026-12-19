import {
  connectionFailureKind,
  describeLocalServerFailure,
  isLocalServerFailureMessage,
} from "core/llm/localServerError";

/**
 * A failure that is likely to pass on its own: a rate limit, an overloaded
 * or unavailable server, or a lost connection. Core has already retried it
 * by its retry policy (core/llm/utils/retryPolicy.ts) and, for a model with
 * routes, tried the other accounts; what is left is the person's call: try
 * again now, wait and try again, or pick another model.
 */
export interface TransientFailure {
  kind: "rate-limit" | "overloaded" | "connection";
  /** How long to wait before trying again: the server's, or a default. */
  waitSeconds: number;
  /** True when the server said how long. */
  waitFromServer: boolean;
  /**
   * What core's retries did, when its message says (retryPolicy.ts,
   * streamRetry.ts): the tries made, the seconds waited between them and
   * the last answer's HTTP status.
   */
  attempts?: number;
  waitedSeconds?: number;
  lastStatus?: number;
}

const DEFAULT_WAIT_SECONDS: Record<TransientFailure["kind"], number> = {
  "rate-limit": 30,
  overloaded: 20,
  connection: 15,
};

/** Longest automatic wait offered; anything longer is left to the person. */
export const MAX_AUTO_RETRY_SECONDS = 600;

export function transientFailure(
  statusCode: number | undefined,
  message: string | undefined,
): TransientFailure | undefined {
  const text = (message ?? "").toLowerCase();
  let kind: TransientFailure["kind"] | undefined;
  if (statusCode === 429 || /rate limit|too many requests|throttl/.test(text)) {
    kind = "rate-limit";
  } else if (
    statusCode === 503 ||
    statusCode === 529 ||
    /overloaded|service unavailable|asked to wait/.test(text)
  ) {
    kind = "overloaded";
  } else if (
    /closed before the response arrived|timed out|econnrefused|econnreset|enotfound|etimedout|fetch failed|socket hang up|network/.test(
      text,
    ) ||
    isLocalServerFailureMessage(message ?? "")
  ) {
    kind = "connection";
  }
  if (!kind) return undefined;

  // RetryWaitTooLongError: "The server asked to wait 3600 s ..."
  const asked = /asked to wait (\d+) s/.exec(message ?? "");
  const waitSeconds = asked ? Number(asked[1]) : DEFAULT_WAIT_SECONDS[kind];
  return {
    kind,
    waitSeconds,
    waitFromServer: !!asked,
    ...retriesOf(message ?? ""),
  };
}

/** The retry history core puts in its final message, where it does. */
function retriesOf(
  message: string,
): Pick<TransientFailure, "attempts" | "waitedSeconds" | "lastStatus"> {
  const out: Pick<
    TransientFailure,
    "attempts" | "waitedSeconds" | "lastStatus"
  > = {};
  const gaveUp =
    /Gave up after (\d+) attempts?(?: with (\d+) s of waits)?/.exec(message);
  const made = /; (\d+) attempts? made/.exec(message);
  const tried = /\(tried (\d+) times?\)/.exec(message);
  const attempts = gaveUp?.[1] ?? made?.[1] ?? tried?.[1];
  if (attempts) out.attempts = Number(attempts);
  if (gaveUp?.[2]) out.waitedSeconds = Number(gaveUp[2]);
  const status = /last answer HTTP (\d{3})/.exec(message);
  if (status) out.lastStatus = Number(status[1]);
  return out;
}

/**
 * One clause on what the retries did, and what could give a different
 * answer: never "try the same again", which is what was just done.
 */
export function describeRetries(failure: TransientFailure): string {
  const parts: string[] = [];
  if (failure.attempts) {
    const tries = failure.attempts === 1 ? "once" : `${failure.attempts} times`;
    const waited = failure.waitedSeconds
      ? `, waiting ${formatWait(failure.waitedSeconds)} in all between tries`
      : "";
    const status = failure.lastStatus
      ? `; the last answer was HTTP ${failure.lastStatus}`
      : "";
    parts.push(`Continuous tried ${tries}${waited}${status}.`);
  }
  switch (failure.kind) {
    case "rate-limit":
      parts.push(
        "Waiting, another model, or more quota on the account may get a different answer.",
      );
      break;
    case "overloaded":
      parts.push("Waiting or another model may get a different answer.");
      break;
    case "connection":
      break;
  }
  return parts.join(" ");
}

export function describeTransientFailure(
  failure: TransientFailure,
  modelTitle: string,
): string {
  switch (failure.kind) {
    case "rate-limit":
      return `${modelTitle} is rate limited right now: the provider is refusing more requests for a while.`;
    case "overloaded":
      return `${modelTitle}'s server is overloaded or unavailable for the moment.`;
    case "connection":
      return `The connection to ${modelTitle} failed, so no reply arrived. Check the network, proxy or local server.`;
  }
}

/**
 * For a connection to a server on this machine or the local network that got
 * no answer: which host and port, and what to check. Core writes the sentence
 * when it knows the address; when only the raw error arrived ("fetch failed"),
 * it is written here from the selected model's address.
 */
export function localServerFailureText(
  message: string | undefined,
  model: { provider?: string; apiBase?: string } | null | undefined,
): string | undefined {
  if (!message) return undefined;
  if (isLocalServerFailureMessage(message)) return message;
  if (!model) return undefined;
  const kind = connectionFailureKind({ message });
  return kind ? describeLocalServerFailure(model, kind) : undefined;
}

/** "45 s", "3 min", "1 h 5 min". */
export function formatWait(seconds: number): string {
  if (seconds < 90) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
