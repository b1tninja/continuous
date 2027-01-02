import type { ModelConfig } from "@continuedev/config-yaml";
import type { ChatHistoryItem, LoopState, SessionUsage } from "core/index.js";
import { expandOrphanedReadNotes } from "core/tools/readDedupWindow.js";
import { isSummaryMessage } from "core/util/summaryMessage.js";

import { activeRunBudget } from "../budget/runLimits.js";
import { getAutoCompactThreshold } from "../compaction.js";
import { environmentNotices, noticesFromTurn } from "../environmentContext.js";
import { sessionCostMark } from "../loop/loopSession.js";
import { services } from "../services/index.js";
import {
  getCurrentSession,
  getSessionLoop,
  getSessionUsage,
} from "../session.js";
import { checkpointIndex, userTurnsIn } from "../stream/checkpoint.js";
import { sentHistory } from "../stream/sentHistory.js";
import { taskListBlockForRequest } from "../stream/taskListBlock.js";
import { maskForSupervisor } from "../util/maskForSupervisor.js";
import { usableServerWindow } from "../util/serverFactsChecks.js";
import { getModelContextLimit } from "../util/tokenizer.js";

import { cacheSection } from "./cacheSection.js";
import { type CapturedRequest, lastCapturedRequest } from "./lastRequest.js";
import {
  buildContextFill,
  type ContextFill,
  type ContextFillInput,
  type ContextRecord,
  type ContextSetup,
} from "./record.js";
import { budgetProgress, contextCost, contextTotals } from "./spend.js";
import { mcpServersByTool } from "./toolGroups.js";

/**
 * The context record of the running session, for `/context` and
 * `GET /state` alike. Synchronous and without side effects: it reads the
 * last captured request and the history. The fill is computed once per
 * state of the two, since `GET /state` is polled.
 */

/** A value, or undefined when its source is missing (test doubles, early start). */
export function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

export interface ContextSource {
  history: ChatHistoryItem[];
  sessionId?: string;
  model?: ModelConfig;
  /** The setup to describe when no request of this session was captured. */
  setup?: ContextSetup;
  /** Describe the next request even when the last one still fits. */
  ignoreRequest?: boolean;
  usage?: SessionUsage;
}

const conversation = (history: readonly ChatHistoryItem[]) =>
  history.filter((i) => i?.message && i.message.role !== "system");

function sameItem(a: ChatHistoryItem, b: ChatHistoryItem): boolean {
  if (a === b || a.message === b.message) return true;
  if (a.message.role !== b.message.role) return false;
  if (a.conversationSummary !== b.conversationSummary) return false;
  const x = a.message.content;
  const y = b.message.content;
  return (
    x === y ||
    (typeof x !== "string" && JSON.stringify(x) === JSON.stringify(y))
  );
}

/** What was added after the captured request, or undefined when it no longer fits. */
function addedSince(
  request: CapturedRequest,
  now: readonly ChatHistoryItem[],
): ChatHistoryItem[] | undefined {
  const then = conversation(request.fullHistory);
  if (now.length < then.length) return undefined;
  if (checkpointIndex(then) !== checkpointIndex(now)) return undefined;
  return then.every((item, i) => sameItem(item, now[i]))
    ? now.slice(then.length)
    : undefined;
}

function noticesFor(sent: readonly ChatHistoryItem[], base: number): string[] {
  const notices = attempt(() => environmentNotices()) ?? [];
  if (!notices.length) return [];
  const users = sent.filter((i) => i.message.role === "user");
  return noticesFromTurn(notices, base, isSummaryMessage(users[0]?.message))
    .filter((n) => n.userTurn < users.length)
    .map((n) => n.text);
}

function windowOf(model: ModelConfig) {
  const configured =
    model.contextLength ?? model.defaultCompletionOptions?.contextLength;
  return {
    windowTokens:
      attempt(() => getModelContextLimit(model)) ?? configured ?? undefined,
    windowAssumed:
      configured === undefined &&
      attempt(() => usableServerWindow(model)) === undefined,
    compactAtTokens: attempt(() => getAutoCompactThreshold(model)),
  };
}

const hasResults = (item: ChatHistoryItem) =>
  !!item.toolCallStates?.some((s) => s.output?.length);

/** The provider's count and the history it covers. */
function coverage(
  request: CapturedRequest,
  added: ChatHistoryItem[],
): Pick<ContextFillInput, "reportedTokens" | "covered"> {
  const usage = request.usage;
  if (!usage) return {};
  const reply = added[0]?.message.role === "assistant" ? added[0] : undefined;
  if (!reply) {
    return {
      reportedTokens: usage.inputTokens,
      ...(added.length > 0 && { covered: request.history }),
    };
  }
  const reportedTokens = usage.inputTokens + usage.outputTokens;
  if (added.length === 1 && !hasResults(reply)) return { reportedTokens };
  return {
    reportedTokens,
    covered: [...request.history, { ...reply, toolCallStates: [] }],
  };
}

function fromRequest(
  request: CapturedRequest,
  added: ChatHistoryItem[],
  all: ChatHistoryItem[],
): ContextFillInput {
  const sent = [...request.history, ...added];
  const turnBase = request.userTurnBase ?? 0;
  return {
    basis: "last-request",
    model: request.model,
    setup: { ...request, notices: noticesFor(sent, turnBase) },
    sent,
    turnBase,
    all,
    ...windowOf(request.model),
    ...coverage(request, added),
    leftOutResults: request.pruned,
    cache: cacheSection(request),
  };
}

function forNextRequest(
  model: ModelConfig,
  setup: ContextSetup,
  all: ChatHistoryItem[],
): ContextFillInput {
  const at = Math.max(0, checkpointIndex(all));
  const next = attempt(() =>
    sentHistory(all, false, model.model, setup.systemMessage),
  ) ?? { history: all.slice(at), userTurnBase: userTurnsIn(all.slice(0, at)) };
  const sent =
    attempt(() => expandOrphanedReadNotes(next.history)) ?? next.history;
  return {
    basis: "next-request",
    model,
    setup: {
      ...setup,
      notices: noticesFor(sent, next.userTurnBase),
      taskListBlock:
        attempt(() => taskListBlockForRequest([...setup.tools])) ??
        setup.taskListBlock,
    },
    sent,
    turnBase: next.userTurnBase,
    all,
    ...windowOf(model),
  };
}

/** The captured request of this session, if any. */
export function sessionRequest(
  sessionId?: string,
): CapturedRequest | undefined {
  const request = lastCapturedRequest();
  if (!request) return undefined;
  return request.sessionId && sessionId && request.sessionId !== sessionId
    ? undefined
    : request;
}

/** Whether the captured request still describes `history`. */
export function requestStillHolds(
  request: CapturedRequest,
  history: readonly ChatHistoryItem[],
): boolean {
  return addedSince(request, conversation(history)) !== undefined;
}

let memo:
  | {
      request?: CapturedRequest;
      usage?: CapturedRequest["usage"];
      setup?: ContextSetup;
      model?: ModelConfig;
      history: ChatHistoryItem[];
      fill: ContextFill;
    }
  | undefined;

function fillFor(source: ContextSource): ContextFill | undefined {
  const all = conversation(source.history);
  const request = source.ignoreRequest
    ? undefined
    : sessionRequest(source.sessionId);
  if (
    memo &&
    memo.request === request &&
    memo.usage === request?.usage &&
    memo.setup === source.setup &&
    memo.model === source.model &&
    memo.history.length === all.length &&
    memo.history.every((item, i) => item === all[i])
  ) {
    return memo.fill;
  }
  let input: ContextFillInput | undefined;
  const added = request && addedSince(request, all);
  if (request && added) {
    input = fromRequest(request, added, all);
  } else {
    const model = source.model ?? request?.model;
    const setup = source.setup ?? request;
    if (model && setup) input = forNextRequest(model, setup, all);
  }
  if (!input) return undefined;
  const servers = mcpServersByTool(
    attempt(() => services.mcp?.getState?.().tools) ?? [],
  );
  const fill = maskForSupervisor(buildContextFill({ ...input, servers }));
  memo = {
    request,
    usage: request?.usage,
    setup: source.setup,
    model: source.model,
    history: all,
    fill,
  };
  return fill;
}

/** The record, or null when there is no request and no setup to describe. */
export function contextRecord(source: ContextSource): ContextRecord | null {
  const fill = fillFor(source);
  if (!fill) return null;
  const usage = attempt(() => getSessionUsage()) ?? source.usage;
  const cost = contextCost(usage);
  const budgets =
    attempt(() =>
      budgetProgress({
        run: activeRunBudget(),
        loop: attempt<LoopState | undefined>(() => getSessionLoop()),
        loopMark: () => sessionCostMark(),
        usage,
      }),
    ) ?? [];
  return {
    ...fill,
    ...maskForSupervisor({
      totals: contextTotals(usage),
      ...(cost && { cost }),
      ...(budgets.length > 0 && { budgets }),
    }),
  };
}

/** The running session's history and id. */
export function liveSource(): ContextSource {
  const session = attempt(() => getCurrentSession());
  return {
    history:
      attempt(() => services.chatHistory.getHistory()) ??
      session?.history ??
      [],
    sessionId: session?.sessionId,
    model: attempt(() => services.model?.getState?.().model) ?? undefined,
  };
}
