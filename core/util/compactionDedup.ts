import type {
  ChatMessage,
  MessagePart,
  ToolCallDelta,
  ToolResultChatMessage,
} from "../index.js";
import { isReadDedupNote } from "../tools/readDedup.js";

/**
 * Deterministic deduplication of the messages a compaction summarises, before
 * the model sees them. A long agent session reads the same file many times,
 * rewrites a file it already wrote, and runs commands whose output does not
 * change; summarising all of that spends the summary request on repeats.
 *
 * The rules only ever replace an earlier copy with a short stub that names
 * what it was and which later message holds the copy that is kept, so nothing
 * is lost without being represented, and the only copy of anything is never
 * touched. Messages are neither added nor removed, and tool calls keep their
 * ids, so every call still has its result.
 *
 *  1. A read repeated with the same tool and arguments: the latest result is
 *     kept, earlier ones point at it.
 *  2. A read or a write of a file that a later whole-file write replaces, or
 *     an edit to a file that a later whole-file read or write shows: the
 *     earlier payload is cut to a short excerpt that points at the later one.
 *  3. A block of text (a tool result, or a part of a user message such as an
 *     attached file) identical to a later one: the latest is kept.
 *
 * Plain TypeScript with no node imports: core, the GUI and the CLI share it.
 */

/** Shorter blocks are not worth a stub. */
export const MIN_DEDUP_CHARS = 200;
/** How much of a superseded write or edit is kept as an excerpt. */
export const EXCERPT_CHARS = 300;

export interface DedupStats {
  /** Earlier results of a read repeated later, by what was read. */
  supersededReads: Record<string, number>;
  /** File payloads (writes, edits, reads) a later write or read replaces. */
  supersededWrites: number;
  /** Tool results identical to a later one. */
  identicalOutputs: number;
  /** Parts of user messages (attachments) identical to a later one. */
  repeatedAttachments: number;
  charsBefore: number;
  charsAfter: number;
}

export interface DedupResult {
  messages: ChatMessage[];
  stats: DedupStats;
}

interface CallInfo {
  name: string;
  /** Canonical arguments: same tool and same key means the same read. */
  key: string;
  path?: string;
  args: Record<string, unknown>;
  kind: "read" | "write" | "edit" | "other";
}

const PATH_KEYS = [
  "filepath",
  "filePath",
  "file_path",
  "path",
  "file",
  "filename",
  "target_file",
];
const WRITE_FIELDS = ["contents", "content", "file_text"];
const EDIT_FIELDS = ["changes", "new_string", "old_string", "edits", "diff"];

function parseArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

/** Keys sorted, so the same arguments in another order are the same key. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value as object)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      );
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function normalPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function classify(call: ToolCallDelta): CallInfo {
  const name = call.function?.name ?? "tool";
  const args = parseArgs(call.function?.arguments);
  const rawPath = PATH_KEYS.map((k) => args[k]).find(
    (v): v is string => typeof v === "string" && v.length > 0,
  );
  const path = rawPath ? normalPath(rawPath) : undefined;
  const lower = name.toLowerCase();
  const writes = /write|create|edit|replace|insert|patch|apply|delete|move/;
  let kind: CallInfo["kind"] = "other";
  if (path && WRITE_FIELDS.some((f) => typeof args[f] === "string")) {
    kind = /edit|replace|patch/.test(lower) ? "edit" : "write";
  } else if (path && writes.test(lower)) {
    kind = "edit";
  } else if (
    /read|view|open|cat\b|get_file/.test(lower) &&
    !writes.test(lower)
  ) {
    kind = "read";
  }
  // The same file written another way ("./a.ts", "a.ts") is the same read
  const keyArgs = { ...args };
  for (const k of PATH_KEYS) {
    if (typeof keyArgs[k] === "string") {
      keyArgs[k] = normalPath(keyArgs[k] as string);
    }
  }
  return { name, key: `${name}:${canonical(keyArgs)}`, path, args, kind };
}

/** A whole-file read: the tool's only argument is the file. */
function wholeFileRead(info: CallInfo): boolean {
  return (
    info.kind === "read" &&
    !!info.path &&
    Object.keys(info.args).every((k) => PATH_KEYS.includes(k))
  );
}

/** A short description of a call, for stubs and the compaction record. */
export function describeCall(info: {
  name: string;
  path?: string;
  args?: Record<string, unknown>;
}): string {
  if (info.path) return `${info.name} ${info.path}`;
  const command = info.args?.command;
  if (typeof command === "string") {
    const line = command.replace(/\s+/g, " ").trim();
    return `${info.name} \`${line.length > 80 ? `${line.slice(0, 80)}…` : line}\``;
  }
  return info.name;
}

function partText(part: MessagePart): string {
  return part.type === "text" ? part.text : "";
}

export function messageChars(message: ChatMessage): number {
  const content = message.content;
  let chars =
    typeof content === "string"
      ? content.length
      : content.reduce((n, p) => n + partText(p).length, 0);
  if (message.role === "assistant") {
    for (const call of message.toolCalls ?? []) {
      chars += call.function?.arguments?.length ?? 0;
    }
  }
  return chars;
}

function excerpt(text: string, chars = EXCERPT_CHARS): string {
  return text.length <= chars ? text : `${text.slice(0, chars)}…`;
}

/** See the module comment. `messages` is not changed. */
export function dedupeForSummary(
  messages: readonly ChatMessage[],
): DedupResult {
  const out: ChatMessage[] = messages.map((m) => ({ ...m }) as ChatMessage);
  const stats: DedupStats = {
    supersededReads: {},
    supersededWrites: 0,
    identicalOutputs: 0,
    repeatedAttachments: 0,
    charsBefore: messages.reduce((n, m) => n + messageChars(m), 0),
    charsAfter: 0,
  };
  const ref = (i: number) => `#${i + 1}`;

  // Each call, and the message that holds its result
  const calls = new Map<string, { info: CallInfo; at: number }>();
  out.forEach((m, i) => {
    if (m.role !== "assistant") return;
    for (const call of m.toolCalls ?? []) {
      if (call.id) calls.set(call.id, { info: classify(call), at: i });
    }
  });
  const infoOf = (m: ToolResultChatMessage) => calls.get(m.toolCallId)?.info;

  // Walking backwards: what a later message already shows
  const latestRead = new Map<string, number>(); // read key -> result index
  const laterWholeWrite = new Map<string, number>(); // path -> call index
  const laterWholeView = new Map<string, number>(); // path -> index (read or write)
  const laterOutput = new Map<string, number>(); // tool result text -> index
  const laterPart = new Map<string, number>(); // user part text -> index
  const stubbed = new Set<number>();

  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role === "tool") {
      const info = infoOf(m);
      const text = m.content ?? "";
      // A read note or diff (tools/readDedup.ts) holds no file: it is never
      // the latest read or a whole view that an earlier full copy defers to,
      // or the summariser would lose the only full copy
      const note = isReadDedupNote(text);
      if (info?.kind === "read" && !note) {
        const later = latestRead.get(info.key);
        const replacedBy = info.path
          ? laterWholeWrite.get(info.path)
          : undefined;
        const by = later ?? replacedBy;
        if (by !== undefined && text.length >= MIN_DEDUP_CHARS) {
          const what = describeCall(info);
          out[i] = {
            ...m,
            content:
              later !== undefined
                ? `[deduplicated: earlier result of ${what} (${text.length} chars); the latest read is in ${ref(later)}]`
                : `[deduplicated: earlier result of ${what} (${text.length} chars); the file was rewritten in ${ref(by)}]`,
          };
          stats.supersededReads[what] = (stats.supersededReads[what] ?? 0) + 1;
          stubbed.add(i);
        } else if (later === undefined) {
          latestRead.set(info.key, i);
        }
        if (info.path && wholeFileRead(info) && !stubbed.has(i)) {
          laterWholeView.set(info.path, i);
        }
      }
      if (!stubbed.has(i) && text.length >= MIN_DEDUP_CHARS) {
        const same = laterOutput.get(text);
        if (same !== undefined) {
          const what = info ? describeCall(info) : "a tool";
          out[i] = {
            ...m,
            content: `[deduplicated: output of ${what} identical to ${ref(same)} (${text.length} chars)]`,
          };
          stats.identicalOutputs++;
          stubbed.add(i);
        } else {
          laterOutput.set(text, i);
        }
      }
    } else if (m.role === "assistant" && m.toolCalls?.length) {
      let changed = false;
      const toolCalls = m.toolCalls.map((call) => {
        if (!call.id) return call;
        const info = calls.get(call.id)?.info;
        if (!info?.path || (info.kind !== "write" && info.kind !== "edit")) {
          return call;
        }
        const later =
          laterWholeWrite.get(info.path) ?? laterWholeView.get(info.path);
        const fields = info.kind === "write" ? WRITE_FIELDS : EDIT_FIELDS;
        let args: Record<string, unknown> | undefined;
        if (later !== undefined) {
          for (const field of [...WRITE_FIELDS, ...EDIT_FIELDS]) {
            const value = info.args[field];
            if (typeof value !== "string" || value.length < 2 * EXCERPT_CHARS) {
              continue;
            }
            args ??= { ...info.args };
            args[field] =
              `${excerpt(value)} [deduplicated: ${value.length - EXCERPT_CHARS} more chars; the file's later state is in ${ref(later)}]`;
          }
        }
        if (info.kind === "write" && fields.some((f) => f in info.args)) {
          // This write is what an earlier payload of the file is replaced by
          laterWholeWrite.set(info.path, i);
          laterWholeView.set(info.path, i);
        }
        if (!args) return call;
        changed = true;
        stats.supersededWrites++;
        return {
          ...call,
          function: { ...call.function, arguments: JSON.stringify(args) },
        };
      });
      if (changed) out[i] = { ...m, toolCalls };
    } else if (m.role === "user" && Array.isArray(m.content)) {
      const parts = m.content.map((part) => {
        const text = partText(part);
        if (text.length < MIN_DEDUP_CHARS) return part;
        const same = laterPart.get(text);
        if (same === undefined) {
          laterPart.set(text, i);
          return part;
        }
        stats.repeatedAttachments++;
        const head = text.split("\n", 1)[0].slice(0, 120);
        return {
          type: "text",
          text: `[deduplicated: attachment identical to one in ${ref(same)} (${text.length} chars), beginning "${head}"]`,
        } as MessagePart;
      });
      out[i] = { ...m, content: parts };
    }
  }
  stats.charsAfter = out.reduce((n, m) => n + messageChars(m), 0);
  return { messages: out, stats };
}
