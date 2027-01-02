import type { ChatHistoryItem, ContextItemWithId, RuleWithSource } from "core";
import { chatMessageIsEmpty } from "core/llm/messages";
import {
  isGlobalRule,
  shouldApplyRule,
} from "core/llm/rules/getSystemMessageWithRules";
import type { RulePolicies } from "core/llm/rules/types";
import {
  hasUnloaded,
  unloadedCalls,
  unloadedEnd,
  unloadedInContext,
} from "core/util/unloadedHistory";

/**
 * Whether a request can be built from a history that has items left on
 * disk (core/util/unloadedHistory.ts), and come out the same as from the
 * whole history.
 */

export const HISTORY_NOT_LOADED =
  "Earlier messages of this conversation are not loaded, so the request was not sent.";

export class HistoryNotLoadedError extends Error {
  constructor() {
    super(HISTORY_NOT_LOADED);
    this.name = "HistoryNotLoadedError";
  }
}

const partly = new WeakMap<readonly ChatHistoryItem[], boolean>();

/** Whether the store's (immutable) history has stubs. Asked per row. */
export function isPartlyLoaded(history: readonly ChatHistoryItem[]): boolean {
  let known = partly.get(history);
  if (known === undefined) {
    known = hasUnloaded(history);
    partly.set(history, known);
  }
  return known;
}

/** The files of a stub's tool results, as rule matching takes them. */
export function unloadedRuleFiles(files: string[]): ContextItemWithId[] {
  return files.map((value) => ({
    id: { providerTitle: "toolCall", itemId: "" },
    name: "",
    description: "",
    content: "",
    uri: { type: "file", value },
  }));
}

/** Rules that apply only where a file matches. */
function scopedRules(
  rules: readonly RuleWithSource[],
  policies: RulePolicies,
): RuleWithSource[] {
  return rules.filter(
    (rule) => policies?.[rule.name || ""] !== "off" && !isGlobalRule(rule),
  );
}

/**
 * True when the items left on disk must be loaded before a request is
 * built: one is inside the context window, or a stub lacks what this
 * request reads of it.
 */
export function requestNeedsUnloaded(
  history: readonly ChatHistoryItem[],
  rules: readonly RuleWithSource[] | undefined,
  policies: RulePolicies | undefined,
  systemTools: boolean,
): boolean {
  const end = unloadedEnd(history);
  if (end === 0) return false;
  if (unloadedInContext(history)) return true;
  const scoped = scopedRules(rules ?? [], policies ?? {});
  // A rule with a pattern reads the file's content, which a stub lacks
  const patterned = scoped
    .filter((rule) => rule.regex)
    .map((rule) => ({ ...rule, regex: undefined }));
  let userSeen = false;
  for (let i = 0; i < end; i++) {
    const item = history[i];
    if (!item.historyUnloaded) {
      if (item.message.role === "user" && !chatMessageIsEmpty(item.message)) {
        userSeen = true;
      }
      continue;
    }
    if (!item.unloadedHistory) return true;
    const calls = unloadedCalls(item);
    if (!calls.length) continue;
    // Tools as text: results travel as user messages, matched by content
    if (systemTools && (scoped.length > 0 || !userSeen)) return true;
    if (!patterned.length) continue;
    for (const call of calls) {
      const files = call.files;
      if (
        files?.length &&
        patterned.some((rule) => shouldApplyRule(rule, files, policies ?? {}))
      ) {
        return true;
      }
    }
  }
  return false;
}
