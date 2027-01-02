import type { Action } from "@reduxjs/toolkit";
import type { ContextItem, SubagentRunState, ToolCallState } from "core";
import {
  editFailureCauseOf,
  editFailureResult,
  isIdeEditTool,
} from "core/edit/editFailure";
import { editRepeatOf } from "core/edit/editRepeat";
import { BuiltInToolNames, CLIENT_TOOLS_IMPLS } from "core/tools/builtIn";
import type { AuditErrorType } from "core/tools/permissions/audit/errorType";
import { mainAuditAgent } from "core/tools/permissions/audit/identity";
import type { ContinueError } from "core/util/errors";
import type { IIdeMessenger } from "../../context/IdeMessenger";
import { registerRuntimeCase } from "../../redux/sessions/runtime";
import type { RootState } from "../../redux/store";
import { findToolCallById } from "../../redux/util";
import { toolStepsOf } from "../../redux/util/toolSteps";
import {
  errorTypeOfThrown,
  reportClientOutcome,
  subagentEnding,
  type CallEnding,
} from "./outcomeReport";

/**
 * Every decided call of a tool this page runs gets one outcome in the audit
 * trail (ROADMAP UR2), however it ends.
 *
 * A call is followed from its decision. `callToolById` reports the end of a
 * call that answers at once, and `handleApplyStateUpdate` that of an edit.
 * Whatever else ends a call (Stop, a rejected diff, a Loop hold, a message
 * sent over it, a session replaced or closed) changes its status in the
 * store, and that change is what is watched.
 */

type Phase =
  /** Decided and not started */
  | "waiting"
  /** `callToolById` is running it and reports its end */
  | "running"
  /** An edit handed to the editor: its end comes with the apply state */
  | "deferred";

interface OpenCall {
  key: string;
  sessionId: string;
  callId: string;
  tool: string;
  messenger: Pick<IIdeMessenger, "post">;
  getState: () => RootState;
  phase: Phase;
  started: boolean;
  approved: boolean;
  startedAt: number;
  subagent?: SubagentRunState;
}

interface Owner {
  getState: () => RootState;
  ideMessenger: Pick<IIdeMessenger, "post">;
}

const MAX_OPEN = 500;
const open = new Map<string, OpenCall>();

const keyOf = (sessionId: string, callId: string) =>
  `${sessionId}\u0000${callId}`;

function isClientTool(name: string | undefined): boolean {
  return !!name && (CLIENT_TOOLS_IMPLS as readonly string[]).includes(name);
}

function quietly(fn: () => void): void {
  try {
    fn();
  } catch {
    // the audit never breaks a tool call
  }
}

/** The call as its own session holds it, shown or parked. */
function stateOf(call: OpenCall): ToolCallState | undefined {
  const root = call.getState();
  const session =
    root.session.id === call.sessionId
      ? root.session
      : root.runtimes?.parked?.[call.sessionId];
  return session ? findToolCallById(session.history, call.callId) : undefined;
}

function settle(call: OpenCall, ending: CallEnding): void {
  if (open.get(call.key) !== call) return;
  open.delete(call.key);
  reportClientOutcome(call.messenger, call.callId, call.tool, () => ({
    started: call.started,
    approved: call.approved,
    ...(call.started ? { durMs: Date.now() - call.startedAt } : {}),
    ...ending,
  }));
}

function track(
  owner: Owner,
  state: ToolCallState,
  phase: Phase,
): OpenCall | undefined {
  const tool = state.toolCall?.function?.name;
  if (!isClientTool(tool)) return undefined;
  const sessionId = owner.getState().session.id;
  const key = keyOf(sessionId, state.toolCallId);
  const known = open.get(key);
  if (known && phase === "running") return known;
  const call: OpenCall = {
    key,
    sessionId,
    callId: state.toolCallId,
    tool,
    messenger: owner.ideMessenger,
    getState: owner.getState,
    phase,
    started: false,
    approved: false,
    startedAt: Date.now(),
  };
  open.delete(key);
  open.set(key, call);
  if (open.size > MAX_OPEN) open.delete(open.keys().next().value!);
  return call;
}

const firstText = (state: ToolCallState | undefined) =>
  state?.output?.[0]?.content ?? "";

/** End a call the store says is over and nobody reported. */
function sweepOne(call: OpenCall): void {
  const now = stateOf(call);
  if (call.phase === "running") {
    // A subagent winds down by itself and then says how its run ended
    if (now?.status === "canceled" && call.tool !== BuiltInToolNames.Subagent) {
      settle(call, { result: "cancelled" });
    }
    return;
  }
  if (!now || now.status === "canceled") {
    settle(call, { result: "cancelled" });
  } else if (now.status === "errored") {
    settle(call, { result: "errored", error: firstText(now) });
  } else if (now.status === "done") {
    settle(call, { result: "done", output: now.output });
  }
}

function sweep(): void {
  for (const call of [...open.values()]) quietly(() => sweepOne(call));
}

let sweepQueued = false;
/** After the actions of this tick: an error's text follows its status. */
function queueSweep(): void {
  if (sweepQueued || open.size === 0) return;
  sweepQueued = true;
  queueMicrotask(() => {
    sweepQueued = false;
    sweep();
  });
}

/** Session actions that can end a call or take it out of the history. */
export const WATCHED_SESSION_ACTIONS: readonly string[] = [
  "cancelToolCall",
  "errorToolCall",
  "acceptToolCall",
  "clearDanglingMessages",
  "abortStream",
  "newSession",
  "submitEditorAndInitAtIndex",
  "truncateHistoryToMessage",
  "deleteMessage",
  "discardPartialReply",
  "restoreHistoryBeforeEdit",
].map((name) => `session/${name}`);

for (const type of WATCHED_SESSION_ACTIONS) {
  registerRuntimeCase(
    { type, match: (action: unknown): action is Action => true },
    () => queueSweep(),
  );
}

/** For tests. */
export function forgetClientOutcomes(): void {
  open.clear();
}

interface Decided {
  policy: string;
  toolCallState: ToolCallState;
}

/**
 * Follow the client calls core just decided. Returns what to call once the
 * turn has started the calls it was going to: an allowed call still waiting
 * then, with no countdown holding it, will not run.
 */
export function followDecidedCalls(
  owner: Owner,
  decided: readonly Decided[],
): () => void {
  const followed: { call: OpenCall; allowed: boolean }[] = [];
  quietly(() => {
    for (const { policy, toolCallState } of decided) {
      if (policy === "disabled") continue;
      const call = track(owner, toolCallState, "waiting");
      if (!call) continue;
      followed.push({
        call,
        allowed: policy === "allowedWithoutPermission",
      });
    }
    queueSweep();
  });
  return () =>
    quietly(() => {
      for (const { call, allowed } of followed) {
        if (open.get(call.key) !== call || call.phase !== "waiting") continue;
        sweepOne(call);
        if (allowed && !stateOf(call)?.askTimer) {
          settle(call, { result: "cancelled" });
        }
      }
    });
}

/**
 * The whole result of the failure a repeat's result quotes, so the same
 * failure gives the same line each time.
 */
function failureBehind(
  history: RootState["session"]["history"],
  toolCall: ToolCallState["toolCall"],
  text: string,
): string {
  const steps = toolStepsOf(history, new Set([toolCall.id]));
  const own = findToolCallById(history, toolCall.id);
  const repeat = editRepeatOf(steps, toolCall.function.name, own?.parsedArgs);
  return repeat?.firstFailure &&
    text.includes(JSON.stringify(repeat.firstFailure))
    ? repeat.firstResult
    : text;
}

/**
 * Arguments that could not be read at all, by the name of the result that
 * refused them. The line kept is fixed: the result's own words change with
 * each repeat, and some quote what the model wrote.
 */
const UNREADABLE_ARGUMENTS = new Map<string, string>([
  ["Invalid JSON", "the arguments were not valid JSON"],
  ["Cut off", "the arguments were cut off at the output limit"],
  ["Incomplete arguments", "the arguments arrived incomplete"],
  ["Tool call not read", "the tool call could not be read"],
]);

function uncheckedFailure(
  history: RootState["session"]["history"],
  now: ToolCallState,
): { error: string; errType?: AuditErrorType } {
  const { toolCall } = now;
  const tool = toolCall.function.name;
  const refused = now.output?.[0]?.name ?? "";
  const unreadable = UNREADABLE_ARGUMENTS.get(refused);
  if (unreadable) {
    return {
      error: `${tool} did not run: ${unreadable}`,
      errType: "invalid-arguments",
    };
  }
  if (refused === "Not checked in time") {
    return { error: firstText(now), errType: "timeout" };
  }
  return {
    error: isIdeEditTool(tool)
      ? failureBehind(history, toolCall, firstText(now))
      : firstText(now),
  };
}

/**
 * A call that failed while its arguments were read or checked has no
 * decision. Its failure is reported all the same: most edit failures end
 * there. `checked` are the calls as they were before the check.
 */
export function reportUncheckedCalls(
  owner: Owner,
  checked: readonly ToolCallState[],
): void {
  quietly(() => {
    const calls = checked.filter((c) =>
      isClientTool(c.toolCall?.function?.name),
    );
    if (calls.length === 0) return;
    const { id, mode, history } = owner.getState().session;
    for (const { toolCallId, toolCall } of calls) {
      const now = findToolCallById(history, toolCallId);
      if (now?.status !== "errored") continue;
      reportClientOutcome(
        owner.ideMessenger,
        toolCallId,
        toolCall.function.name,
        () => ({
          result: "errored",
          started: false,
          ...uncheckedFailure(history, now),
          undecided: { sessionId: id, agent: mainAuditAgent(id, mode) },
        }),
      );
    }
  });
}

export interface ClientCallOutcome {
  /** The tool itself starts now */
  started(): void;
  /** The final state of the run a subagent call drove */
  subagentEnded(run: SubagentRunState): void;
  /** The tool returned */
  returned(result: {
    output?: ContextItem[];
    respondImmediately: boolean;
    error?: ContinueError;
  }): void;
  /** The call will not run */
  abandoned(error?: string): void;
}

const NOTHING: ClientCallOutcome = {
  started() {},
  subagentEnded() {},
  returned() {},
  abandoned() {},
};

function endingOf(
  call: OpenCall,
  given: ToolCallState,
  result: Parameters<ClientCallOutcome["returned"]>[0],
): CallEnding | undefined {
  const now = stateOf(call);
  const cancelled = now?.status === "canceled";
  if (call.tool === BuiltInToolNames.Subagent) {
    if (result.error) {
      return {
        result: cancelled ? "cancelled" : "errored",
        error: result.error.message,
        errType: errorTypeOfThrown(result.error),
        subagent: { status: "failed", toolCalls: [] },
      };
    }
    const run =
      now?.subagent?.status === "interrupted"
        ? now.subagent
        : (call.subagent ?? now?.subagent);
    if (run) {
      const ending = subagentEnding(run, result.output);
      return cancelled ? { ...ending, result: "cancelled" } : ending;
    }
  }
  if (cancelled) return { result: "cancelled" };
  if (result.error) {
    return {
      result: "errored",
      error: isIdeEditTool(call.tool)
        ? editFailureResult({
            tool: call.tool,
            file: given.parsedArgs?.filepath,
            cause: editFailureCauseOf(result.error.reason),
            detail: result.error.message,
          })
        : result.error.message,
      errType: errorTypeOfThrown(result.error),
    };
  }
  if (result.respondImmediately || !isIdeEditTool(call.tool)) {
    return { result: "done", output: result.output };
  }
  return undefined;
}

/** `callToolById` takes the call. */
export function beginClientCall(
  owner: Owner,
  given: ToolCallState,
  autoApproved: boolean | undefined,
): ClientCallOutcome {
  let call: OpenCall | undefined;
  quietly(() => {
    call = track(owner, given, "running");
    if (!call) return;
    call.phase = "running";
    call.getState = owner.getState;
    call.messenger = owner.ideMessenger;
    call.startedAt = Date.now();
    if (!autoApproved) call.approved = true;
  });
  if (!call) return NOTHING;
  const c = call;
  return {
    started: () => {
      c.started = true;
      c.startedAt = Date.now();
    },
    subagentEnded: (run) => {
      c.subagent = run;
    },
    returned: (result) =>
      quietly(() => {
        const ending = endingOf(c, given, result);
        if (ending) {
          settle(c, ending);
          return;
        }
        // The editor may have answered before the tool returned
        c.phase = "deferred";
        sweepOne(c);
      }),
    abandoned: (error) =>
      quietly(() =>
        settle(
          c,
          error === undefined
            ? { result: "cancelled" }
            : { result: "errored", error },
        ),
      ),
  };
}

/** The apply step ended an edit. */
export function endClientEdit(
  getState: () => RootState,
  callId: string,
  ending: CallEnding,
): void {
  quietly(() => {
    const call = open.get(keyOf(getState().session.id, callId));
    if (call && call.started) settle(call, ending);
  });
}
