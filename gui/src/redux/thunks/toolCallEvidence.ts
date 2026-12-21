import { Tool, ToolCallState } from "core";
import {
  buildToolCallEvidence,
  CallInput,
  formatToolCallEvidence,
  summarizeToolCallEvidence,
  ToolCallDeltaRecorder,
} from "core/tools/toolCallEvidence";
import { setToolCallEvidence } from "../slices/sessionSlice";

/**
 * Where the IDE keeps the evidence record of a malformed reply
 * (core/tools/toolCallEvidence.ts), and why there: the session's own record
 * is the one thing a person can already find, copy from and send. The record
 * rides on the calls that survived the reply (`ToolCallState.evidence`, which
 * the card offers as "Copy details" and the saved session keeps). A reply
 * that left no call (every call dropped, or the text-format parser failed)
 * has no card, so the latest such record is also held here, for the stream
 * error's "Copy details". The debug prompt log is off by default and so
 * cannot be the place for something that must already exist when the first
 * malformed call happens.
 */
let latest: string | undefined;

/** The latest record, for an error with no call to carry it. */
export function latestToolCallEvidence(): string | undefined {
  return latest;
}

/** For tests. */
export function clearLatestToolCallEvidence(): void {
  latest = undefined;
}

export interface ReplyEvidenceMeta {
  provider?: string;
  model?: string;
  format: "native" | "text";
  dialect?: string;
  reasoning?: boolean;
  /** The tools this request offered. */
  offered: Tool[];
}

/** What a call looked like before anything touched it. */
export interface CallSnapshot {
  toolCallId: string;
  name: string;
  args: string;
}

export function snapshotCalls(calls: ToolCallState[]): CallSnapshot[] {
  return calls
    .filter((c) => c.status === "generating")
    .map((c) => ({
      toolCallId: c.toolCallId,
      name: c.toolCall.function.name,
      args: c.toolCall.function.arguments ?? "",
    }));
}

function resultText(call: ToolCallState | undefined): string | undefined {
  if (!call || call.status !== "errored") return undefined;
  const text = call.output?.[0]?.content;
  return typeof text === "string" ? text : undefined;
}

/**
 * Called once the reply's calls are resolved. `before` is the calls as they
 * were merged (stray deltas included), `after` the calls now: a call missing
 * from `after` was dropped, one whose name changed was an alias of a tool on
 * offer. Records nothing when no condition fired.
 */
export function recordToolCallEvidence(
  dispatch: (action: ReturnType<typeof setToolCallEvidence>) => unknown,
  input: {
    before: CallSnapshot[];
    after: ToolCallState[];
    recorder: ToolCallDeltaRecorder;
    meta: ReplyEvidenceMeta;
    /** The text-format parser's error, when it threw. */
    parseError?: unknown;
  },
): string | undefined {
  const { before, after, recorder, meta } = input;
  if (before.length === 0 && recorder.count === 0 && !input.parseError) {
    return undefined;
  }
  const offeredByName = new Map(meta.offered.map((t) => [t.function.name, t]));
  const nowById = new Map(after.map((c) => [c.toolCallId, c]));
  const calls: CallInput[] = before.map((snap) => {
    const now = nowById.get(snap.toolCallId);
    const name = now?.toolCall.function.name ?? snap.name;
    const tool = offeredByName.get(name);
    return {
      name,
      args: now?.toolCall.function.arguments ?? snap.args,
      dropped: !now,
      // With no tool list there is nothing to check a name against
      offered: offeredByName.size === 0 ? true : !!tool,
      requiredCount: tool?.function.parameters?.required?.length,
      result: resultText(now),
    };
  });
  const evidence = buildToolCallEvidence({
    provider: meta.provider,
    model: meta.model,
    format: meta.format,
    dialect: meta.dialect,
    reasoning: meta.reasoning,
    toolsOffered: meta.offered.length,
    recorder,
    calls,
    parseError: input.parseError,
  });
  if (!evidence) return undefined;
  const text = formatToolCallEvidence(evidence);
  latest = text;
  console.warn(summarizeToolCallEvidence(evidence));
  const surviving = before
    .map((s) => s.toolCallId)
    .filter((id) => nowById.has(id));
  if (surviving.length > 0) {
    dispatch(setToolCallEvidence({ toolCallIds: surviving, evidence: text }));
  }
  return text;
}
