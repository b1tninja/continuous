import type { ModelDescription } from "core";
import { DEFAULT_CONTEXT_LENGTH } from "core/llm/constants";
import { summaryRetryFor } from "core/util/compactionFallback";
import type { CompactionPlan } from "core/util/compactionPlan";
import type { CompactionFailure } from "../redux/thunks/compactionFlights";

/**
 * What the person reads when a turn stops because the conversation could
 * not be compacted: what happened, why it stopped below 100%, and what to
 * do. The buttons under it are CompactionRecoveryActions.
 */

export const CONTEXT_SETTINGS_PATH = "Models → Configure → Context & cost";

/** What the recovery buttons under the message need. */
export interface CompactionRecovery {
  /** The plan that was due, for "Continue without compacting". */
  planId: string;
  /** "retry" after a failure, "compact" when none was tried. */
  compact: "retry" | "compact";
  /** Start the retry with the lighter request. */
  lighter?: boolean;
  /** How many old tool results clearing would take out, and their tokens. */
  clear?: { count: number; tokens: number };
  /** Offer the model's settings. */
  settings?: boolean;
  /** The turn was being resumed: carry on through Resume. */
  resume?: boolean;
}

export interface BlockedFacts {
  result: "failed" | "none";
  model: ModelDescription;
  plan: CompactionPlan;
  failure?: CompactionFailure;
  /** The window compaction plans for. */
  window?: number;
  /** Where compaction is due, in tokens. */
  forceAt: number;
  /** The count that made compaction due, when above the plan's. */
  measured?: number;
  pruned?: boolean;
  local: boolean;
  enabled: boolean;
  /** The message is followed by the recovery buttons. */
  actions?: boolean;
}

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const pct = (n: number, of: number) =>
  of > 0 ? Math.round((100 * n) / of) : 0;

/** `text` as one sentence that ends with a full stop. */
export function sentence(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  const short = one.length > 400 ? `${one.slice(0, 399).trimEnd()}…` : one;
  if (!short) return "";
  return /[.!?…]$/.test(short) ? short : `${short}.`;
}

function whatHappened(f: BlockedFacts): string {
  if (f.result === "none") {
    if (!f.enabled && f.model.contextManagement?.plannedCompaction === false) {
      return "The agent paused because the conversation needs compacting and automatic compaction is off for this model.";
    }
    return f.enabled
      ? "The agent paused because the conversation needs compacting. This is a cloud model, where a summary costs money, and no summary is prepared."
      : "The agent paused because the conversation needs compacting. Automatic compaction is off by default on a cloud model, where a summary costs money, and no summary is prepared.";
  }
  const failure = f.failure;
  const why = failure?.reason.trim() ?? "";
  switch (failure?.kind) {
    case "stale":
      return "Compaction failed: the messages being summarised changed while the summary was made, so it was discarded.";
    case "storage":
      return `Compaction failed: the session could not be saved or loaded. ${sentence(why)}`.trim();
    case "room":
      return `Compaction did not free enough room: ${sentence(why)}`;
    case "thrash":
      return `The agent paused because compaction is not keeping up: ${sentence(why)}`;
    default: {
      const tries =
        failure?.attempts && failure.attempts > 1
          ? ` after ${failure.attempts} tries`
          : "";
      return `Compaction failed: the summary could not be built${tries}${why ? `: ${sentence(why)}` : "."}`;
    }
  }
}

function howFull(f: BlockedFacts, window: number): string {
  const limit = `Compaction is due at ${pct(f.forceAt, window)}% so that the reply still has room.`;
  const after = f.failure?.kind === "room" ? f.failure.after : undefined;
  if (after !== undefined) {
    return `The conversation now fills about ${pct(after, window)}% of the ${fmt(window)}-token context window. ${limit}`;
  }
  const used = Math.max(f.plan.tokens.total, f.measured ?? 0);
  if (f.pruned && used < f.forceAt) {
    return `The last request already had to leave out older messages to fit the ${fmt(window)}-token context window.`;
  }
  return `The conversation fills about ${pct(used, window)}% of the ${fmt(window)}-token context window. ${limit}`;
}

function summaryAdvice(f: BlockedFacts): string {
  const why = f.failure?.reason;
  switch (why ? summaryRetryFor(why) : "lighter") {
    case "lighter":
      return "Try compacting again.";
    case "again":
      return "Check that the model server is responding, then try compacting again.";
    default:
      return "Fix that cause first: compacting again fails the same way until then.";
  }
}

function advice(f: BlockedFacts, window: number): string {
  const unknown =
    f.model.contextLengthSource === "unknown" || f.model.contextLength == null;
  const parts: string[] = [];
  const kind = f.result === "failed" ? (f.failure?.kind ?? "summary") : "none";
  if (kind === "none") {
    parts.push(
      f.actions
        ? "Choose Compact and continue to make a summary now."
        : "Use Compact now in the context meter.",
    );
    if (f.local) {
      parts.push(
        `To have this done automatically, turn on "prepare the compaction summary in the background" (contextManagement.plannedCompaction) under ${CONTEXT_SETTINGS_PATH}.`,
      );
    }
  } else if (kind === "room" || kind === "thrash") {
    parts.push(
      f.failure?.headHeavy
        ? "The system prompt and tool definitions take up most of the window. Turn off tools or MCP servers you do not need, or use a model with a larger window."
        : "A large file or tool result is probably filling the window. Ask for smaller parts of it, or start a new session.",
    );
    parts.push(`The context length is set under ${CONTEXT_SETTINGS_PATH}.`);
  } else if (kind === "storage") {
    parts.push("Check that the disk has free space, then retry.");
  } else if (kind === "stale") {
    parts.push("Retry to summarise the conversation as it is now.");
  } else {
    parts.push(summaryAdvice(f));
  }
  if (unknown) {
    parts.push(
      `No published window is known for this model, so ${fmt(window)} tokens is assumed. Set the real one under ${CONTEXT_SETTINGS_PATH}.`,
    );
  }
  if (f.actions) {
    parts.push(
      "Continuing without compacting lets the oldest messages be left out of the request.",
    );
  }
  return parts.join(" ");
}

export function blockedMessage(f: BlockedFacts): string {
  const window = f.window ?? f.model.contextLength ?? DEFAULT_CONTEXT_LENGTH;
  return [whatHappened(f), howFull(f, window), advice(f, window)].join("\n");
}

/** Whether the model's settings are a likely remedy. */
export function settingsHelp(f: BlockedFacts): boolean {
  const kind = f.failure?.kind;
  return (
    f.model.contextLengthSource === "unknown" ||
    f.model.contextLength == null ||
    kind === "room" ||
    kind === "thrash" ||
    (f.result === "none" && f.local)
  );
}
