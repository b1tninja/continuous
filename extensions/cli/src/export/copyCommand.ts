import chalk from "chalk";
import type { ChatHistoryItem } from "core/index.js";
import { HIDDEN_CHARACTERS } from "core/util/hiddenCharacters.js";

import { services } from "../services/index.js";
import { getCurrentSession } from "../session.js";
import type { SlashCommandResult } from "../ui/hooks/useChat.types.js";
import {
  type CopyOutcome,
  copyToClipboard,
  writeCopyTempFile,
} from "../util/clipboardWrite.js";

import { codeBlocks } from "./codeBlocks.js";
import { maskedCountLine } from "./exportCommand.js";
import { maskedBetween, messageTextCounted } from "./transcript.js";

/**
 * `/copy [n] [code [k]] [--raw] [--file]`: the Markdown source of the last
 * reply on the clipboard (plans/ROADMAP.md UX44). `/copy 2` takes the reply
 * before it; `/copy code` takes its last code block, `/copy code 1` its
 * first. Reasoning and tool calls are left out and secrets are masked as
 * `/export` masks them.
 */

const USAGE = "Usage: /copy [n] [code [k]] [--raw] [--file]";
const FLAGS = new Set(["--raw", "--file"]);
const GRAMMAR = /^(?:([1-9]\d{0,5}))? ?(code)? ?(?:([1-9]\d{0,5}))?$/;

export const RAW_COPY_WARNING =
  "--raw: nothing was masked. The copy holds the reply as it is, keys, tokens and passwords included.";

/** Joiners and emoji variation selectors stay: emoji and several scripts need them. */
const KEPT = new Set(["\u200C", "\u200D", "\uFE0E", "\uFE0F"]);
// C0 and C1 controls other than tab and line feed, and DEL
const CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** `\n` line ends, without hidden and control characters. */
export function cleanForCopy(text: string): { text: string; removed: number } {
  let removed = 0;
  const drop = () => {
    removed += 1;
    return "";
  };
  const clean = text
    .replace(/\r\n?/g, "\n")
    .replace(HIDDEN_CHARACTERS, (c) => (KEPT.has(c) ? c : drop()))
    .replace(CONTROLS, drop);
  return { text: clean, removed };
}

interface Copy {
  text: string;
  masked: number;
  removed: number;
}

const cleaned = (t: string) => cleanForCopy(t).text;

function copyOf(item: ChatHistoryItem, raw: boolean): Copy {
  let removed = 0;
  const { text, masked } = messageTextCounted(item, {
    raw,
    clean: (source) => {
      const result = cleanForCopy(source);
      removed = result.removed;
      return result.text;
    },
  });
  return { text, masked, removed };
}

const isReply = (item: ChatHistoryItem) =>
  item.message.role === "assistant" && item.conversationSummary === undefined;

/** The nth reply with text, counted from the end; and how many were seen. */
function nthReply(
  history: readonly ChatHistoryItem[],
  n: number,
): { item?: ChatHistoryItem; seen: number } {
  let seen = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (!isReply(history[i])) continue;
    // Counted without masking; only the chosen one is masked
    if (!messageTextCounted(history[i], { raw: true, clean: cleaned }).text) {
      continue;
    }
    seen += 1;
    if (seen === n) return { item: history[i], seen };
  }
  return { seen };
}

interface Parsed {
  n: number;
  code: boolean;
  /** The code block, from 1; the last when absent. */
  block?: number;
  raw: boolean;
  file: boolean;
}

function parse(args: string[]): Parsed | undefined {
  const given = args.filter(Boolean);
  const m = GRAMMAR.exec(given.filter((a) => !FLAGS.has(a)).join(" "));
  // A second number needs `code` before it
  if (!m || (m[3] && !m[2])) return undefined;
  return {
    n: m[1] ? Number(m[1]) : 1,
    code: !!m[2],
    block: m[3] ? Number(m[3]) : undefined,
    raw: given.includes("--raw"),
    file: given.includes("--file"),
  };
}

const count = (v: number, one: string) =>
  `${v.toLocaleString("en-US")} ${one}${v === 1 ? "" : "s"}`;

/** The same block of another rendering, when both have as many blocks. */
function counterpart(text: string, at: number, of: number) {
  const blocks = codeBlocks(text);
  return blocks.length === of ? blocks[at].content : undefined;
}

/**
 * One code block, cut from the reply after masking so that the masker saw
 * its surroundings. The counts are the block's own where they can be told.
 */
function blockOf(
  item: ChatHistoryItem,
  whole: Copy,
  { block }: Parsed,
): { copy: Copy; label: string; several: boolean } | { problem: string } {
  const blocks = codeBlocks(whole.text);
  const of = blocks.length;
  if (of === 0) return { problem: "That reply has no code block to copy." };
  const k = block ?? of;
  if (k > of) {
    return { problem: `That reply has only ${count(of, "code block")}.` };
  }
  const { content, language } = blocks[k - 1];
  let { masked, removed } = whole;
  if (masked > 0) {
    const plain = counterpart(
      messageTextCounted(item, { raw: true, clean: cleaned }).text,
      k - 1,
      of,
    );
    if (plain !== undefined) masked = maskedBetween(plain, content);
  }
  if (removed > 0) {
    const source = counterpart(
      messageTextCounted(item, {
        raw: true,
        clean: (t) => t.replace(/\r\n?/g, "\n"),
      }).text,
      k - 1,
      of,
    );
    if (source !== undefined) removed = cleanForCopy(source).removed;
  }
  const which = of === 1 ? "the code block" : `code block ${k} of ${of}`;
  return {
    copy: { text: content, masked, removed },
    label: `${which}${language ? ` (${language})` : ""}, `,
    several: of > 1 && block === undefined,
  };
}

function outcomeLine(
  outcome: CopyOutcome,
  size: string,
  asked: boolean,
  again: string,
): string {
  switch (outcome.method) {
    case "helper":
      return `Copied ${size} to the clipboard (${outcome.helper}${outcome.tmux ? " and tmux" : ""}).`;
    case "osc52":
      return `Sent ${size} to the terminal's clipboard (OSC 52${outcome.via ? ` through ${outcome.via}` : ""}). The terminal does not confirm it; if nothing pastes, ${again} --file saves it to a file.`;
    case "file": {
      if (asked) return `Saved ${size} to ${outcome.path}.`;
      const why = outcome.tooLong
        ? "This is too long for the terminal's clipboard."
        : "No clipboard is available here.";
      return `${why} Saved ${size} to ${outcome.path}.`;
    }
  }
}

function liveHistory(): ChatHistoryItem[] {
  try {
    return services.chatHistory.getHistory();
  } catch {
    return getCurrentSession().history ?? [];
  }
}

export interface CopyDeps {
  history: () => ChatHistoryItem[];
  copy: (text: string) => Promise<CopyOutcome>;
  save: (text: string) => string;
}

const DEFAULT_DEPS: CopyDeps = {
  history: liveHistory,
  copy: (text) => copyToClipboard(text),
  save: (text) => writeCopyTempFile(text),
};

/** The command that repeats this choice. */
function commandFor({ n, code, block }: Parsed, k = block): string {
  return ["/copy", n === 1 ? "" : n, code ? "code" : "", k ?? ""]
    .filter(Boolean)
    .join(" ");
}

function report(
  parsed: Parsed,
  chosen: { copy: Copy; label?: string; several?: boolean },
  outcome: CopyOutcome,
): string {
  const { copy, label = "", several } = chosen;
  const { raw, file } = parsed;
  const again = commandFor(parsed);
  const size = label + count(Array.from(copy.text).length, "character");
  const parts = [
    outcomeLine(outcome, size, file, raw ? `${again} --raw` : again),
  ];
  if (several) parts.push(`${commandFor(parsed, 1)} takes the first.`);
  if (copy.removed > 0) {
    parts.push(`${count(copy.removed, "hidden character")} removed.`);
  }
  if (raw) parts.push(RAW_COPY_WARNING);
  else if (copy.masked > 0) {
    parts.push(
      `${maskedCountLine(copy.masked)} ${again}${file ? " --file" : ""} --raw copies without masking.`,
    );
  }
  const warn = raw || (outcome.method === "file" && !file);
  return (warn ? chalk.yellow : chalk.green)(parts.join(" "));
}

export async function handleCopyCommand(
  args: string[],
  deps: CopyDeps = DEFAULT_DEPS,
): Promise<SlashCommandResult> {
  const say = (output: string) => ({ exit: false, output });
  const parsed = parse(args);
  if (!parsed) return say(chalk.yellow(USAGE));
  try {
    const { item, seen } = nthReply(deps.history(), parsed.n);
    if (!item) {
      return say(
        chalk.yellow(
          seen === 0
            ? "Nothing to copy yet: there is no reply in this session."
            : `This session has only ${seen} ${seen === 1 ? "reply" : "replies"} to copy.`,
        ),
      );
    }
    const whole = copyOf(item, parsed.raw);
    const chosen = parsed.code ? blockOf(item, whole, parsed) : { copy: whole };
    if ("problem" in chosen) return say(chalk.yellow(chosen.problem));
    const { text } = chosen.copy;
    const outcome: CopyOutcome = parsed.file
      ? { method: "file", path: deps.save(text) }
      : await deps.copy(text);
    return say(report(parsed, chosen, outcome));
  } catch (error) {
    return say(
      chalk.red(
        `Could not copy the reply: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
}
