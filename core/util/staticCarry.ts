import type { ChatMessage } from "../index.js";
import { CONTEXT_CLOSE, ENVIRONMENT_UPDATE_OPEN } from "./environmentUpdate";
import { renderChatMessage } from "./messageContent";
import { TASK_LIST_BLOCK_CLOSE, TASK_LIST_BLOCK_OPEN } from "./taskPlan";

/**
 * What a message told the model once and a later request must still tell it,
 * when the message itself is no longer sent as it was: dropped by the block
 * drop (llm/countTokens.ts), or its body replaced by a stub (history ageing,
 * "Choose what to keep"). Found in the message's text by the tags the
 * builders write:
 *
 * - the environment block (`<context name="environment">`), on the first
 *   user message;
 * - a change of folder or shell and a date notice
 *   (`<context name="environment-update">`); of the date notices only the
 *   last is carried. Editor and command notices are not: they are told again
 *   when they still hold;
 * - a Loop run's plan block (`<task_list>`), on the run's first message;
 * - the rule notes (`<rule name="...">`) that end a message: a rule a later
 *   message or tool result was the first to match rides on that message only.
 *
 * Plain TypeScript with no node imports: the GUI and core share it.
 */

/** environmentPrompt.ts ENVIRONMENT_BLOCK_OPEN, which imports node:crypto. */
export const ENVIRONMENT_BLOCK_TAG = '<context name="environment">';

const RULE_NOTE = String.raw`<rule(?: name="[^"\n]*")?>\n(?:(?!\n</rule>)[\s\S])*\n</rule>`;
const TRAILING_RULE_NOTES = new RegExp(
  String.raw`(?:^|\n\n)(${RULE_NOTE}(?:\n\n${RULE_NOTE})*)\s*$`,
);
const DATE_NOTICE_LINE = "Today's date is now ";

/** The rule notes that end `text`, joined as they were; "" when none. */
export function trailingRuleNotes(text: string): string {
  return TRAILING_RULE_NOTES.exec(text)?.[1] ?? "";
}

/**
 * The stub that replaces a tool result, with the rule notes that ended the
 * result after it: the rule stays told when the output is removed or aged.
 */
export function stubKeepingRuleNotes(stub: string, original: string): string {
  const notes = trailingRuleNotes(original);
  return notes ? `${stub}\n\n${notes}` : stub;
}

/** Every `open ... close` block in `text`, in order. */
function blocks(text: string, open: string, close: string): string[] {
  const out: string[] = [];
  let at = text.indexOf(open);
  while (at >= 0) {
    const end = text.indexOf(close, at + open.length);
    if (end < 0) break;
    out.push(text.slice(at, end + close.length));
    at = text.indexOf(open, end + close.length);
  }
  return out;
}

/** The parts of one message that are carried: see the module comment. */
export interface CarriedParts {
  environment: string[];
  plans: string[];
  notices: string[];
  rules: string[];
}

export function carriedPartsOf(message: ChatMessage): CarriedParts {
  const parts: CarriedParts = {
    environment: [],
    plans: [],
    notices: [],
    rules: [],
  };
  if (message.role !== "user" && message.role !== "tool") return parts;
  const text = renderChatMessage(message);
  const notes = trailingRuleNotes(text);
  if (notes) parts.rules.push(notes);
  if (message.role === "tool") return parts;
  parts.environment = blocks(text, ENVIRONMENT_BLOCK_TAG, CONTEXT_CLOSE);
  parts.plans = blocks(text, TASK_LIST_BLOCK_OPEN, TASK_LIST_BLOCK_CLOSE);
  parts.notices = blocks(text, ENVIRONMENT_UPDATE_OPEN, CONTEXT_CLOSE);
  return parts;
}

/** `text` without the carried parts in it: what the person wrote and attached. */
export function withoutCarriedParts(message: ChatMessage): string {
  let text = renderChatMessage(message);
  const parts = carriedPartsOf(message);
  for (const part of [
    ...parts.environment,
    ...parts.plans,
    ...parts.notices,
    ...parts.rules,
  ]) {
    text = text.replace(part, "");
  }
  return text.trim();
}

/**
 * The text to carry for `dropped`, in order: the environment, the plan
 * blocks, the rule notes, the change notices and the last date notice. ""
 * when there is nothing. Each part once, so a part already in the head is
 * not told twice (`head` is the text it joins).
 */
export function carriedText(dropped: ChatMessage[], head = ""): string {
  const all = dropped.map(carriedPartsOf);
  const notices = all.flatMap((p) => p.notices);
  const lastDate = notices.filter((n) => n.includes(DATE_NOTICE_LINE)).at(-1);
  const ordered = [
    ...all.flatMap((p) => p.environment).slice(0, 1),
    ...all.flatMap((p) => p.plans),
    ...all.flatMap((p) => p.rules),
    ...notices.filter((n) => !n.includes(DATE_NOTICE_LINE) || n === lastDate),
  ];
  const seen = new Set<string>();
  return ordered
    .filter((part) => {
      if (seen.has(part) || head.includes(part)) return false;
      seen.add(part);
      return true;
    })
    .join("\n\n");
}
