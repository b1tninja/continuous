import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import type { ChatHistoryItem } from "..";
import type { ContextClass } from "../llm/contextThresholds";
import {
  formatReplayScores,
  poolScores,
  prepareSession,
  replaySession,
  type ReplayScore,
} from "./contextReplay";
import { blobReader, replaySessionLog, sessionFromReplay } from "./sessionLog";

/**
 * Prints the context replay table (contextReplay.ts) for recorded sessions.
 * Skipped unless CONTEXT_REPLAY_SESSIONS is set, so the normal run does
 * nothing. Run it through the wrapper:
 *
 *   cd core && npm run replay:context -- --sessions ~/.continuous/sessions
 *
 * Environment:
 *   CONTEXT_REPLAY_SESSIONS=<path,...>  session files (.jsonl, .json) or folders of them
 *   CONTEXT_REPLAY_WINDOW=<tokens>      context window to simulate (default 65536)
 *   CONTEXT_REPLAY_CLASS=local|cloud    whose compaction thresholds (default local)
 *   CONTEXT_REPLAY_MIN_ITEMS=<n>        skip sessions shorter than this (default 20)
 *   CONTEXT_REPLAY_PER_SESSION=1        also print a table per session
 *   CONTEXT_REPLAY_OUT=<path>           also write the report here
 *
 * The sessions are only read. The report holds counts and the first eight
 * characters of each session id: no message text, no tool output.
 */
const input = process.env.CONTEXT_REPLAY_SESSIONS;

const SKIPPED_FILES = /^(crash-|delta-|readers-)/;

function sessionFiles(spec: string): string[] {
  const files: string[] = [];
  for (const entry of spec
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (!existsSync(entry)) throw new Error(`No such file or folder: ${entry}`);
    if (statSync(entry).isDirectory()) {
      const names = readdirSync(entry).sort();
      const logs = new Set(
        names.filter((n) => n.endsWith(".jsonl")).map((n) => n.slice(0, -6)),
      );
      for (const name of names) {
        if (SKIPPED_FILES.test(name)) continue;
        // A session kept as both forms is read from its log
        if (name.endsWith(".jsonl")) files.push(path.join(entry, name));
        else if (name.endsWith(".json") && !logs.has(name.slice(0, -5))) {
          if (name !== "sessions.json") files.push(path.join(entry, name));
        }
      }
    } else files.push(entry);
  }
  return files;
}

/** The history of one session file, read-only. Undefined when it holds none. */
function readHistory(file: string): ChatHistoryItem[] | undefined {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".jsonl")) {
    const replay = replaySessionLog(text);
    if (!replay || "reason" in replay) return undefined;
    const id = path.basename(file, ".jsonl");
    const read = blobReader(path.join(path.dirname(file), id, "blobs"));
    return sessionFromReplay(replay, read, { missing: new Set<string>() })
      .history;
  }
  const parsed = JSON.parse(text);
  const history = Array.isArray(parsed) ? parsed : parsed?.history;
  if (!Array.isArray(history)) return undefined;
  return history.map((item: any) =>
    item && typeof item === "object" && "message" in item
      ? item
      : { message: item, contextItems: [] },
  );
}

describe.skipIf(!input)("context replay report", () => {
  it(
    "prints the table",
    () => {
      const windowTokens = Number(process.env.CONTEXT_REPLAY_WINDOW) || 65536;
      const contextClass = (process.env.CONTEXT_REPLAY_CLASS ??
        "local") as ContextClass;
      const minItems = Number(process.env.CONTEXT_REPLAY_MIN_ITEMS) || 20;
      const perSession = !!process.env.CONTEXT_REPLAY_PER_SESSION;

      const seenMessages = new Set<string>();
      const scored: { id: string; items: number; scores: ReplayScore[] }[] = [];
      const skipped: string[] = [];
      for (const file of sessionFiles(input!)) {
        const id = path.basename(file).slice(0, 8);
        let history: ChatHistoryItem[] | undefined;
        try {
          history = readHistory(file);
        } catch {
          history = undefined;
        }
        if (!history || history.length < minItems) {
          skipped.push(
            `${id} (${history ? `${history.length} items` : "unreadable"})`,
          );
          continue;
        }
        // A fork repeats its parent's messages: counted once
        let shared = 0;
        for (const item of history) {
          const messageId = (item.message as { id?: string }).id;
          if (!messageId) continue;
          if (seenMessages.has(messageId)) shared++;
          else seenMessages.add(messageId);
        }
        if (shared > history.length / 2) {
          skipped.push(
            `${id} (fork, ${shared} of ${history.length} items shared)`,
          );
          continue;
        }
        const prepared = prepareSession(history);
        if (!prepared.requests.length) {
          skipped.push(`${id} (no requests)`);
          continue;
        }
        scored.push({
          id,
          items: history.length,
          scores: replaySession(prepared, { windowTokens, contextClass }),
        });
      }

      const parts = [
        `Context replay of ${scored.length} sessions, window ${windowTokens} tokens, ${contextClass} thresholds. Offline: the recorded calls are replayed as they were; tokens are characters / 4. Row 1 is the baseline (no masking, the recording's own compaction); the simulated rows compact at the shipped force share and keep the shipped tail.`,
        "",
        "Pooled:",
        "",
        formatReplayScores(poolScores(scored.map((s) => s.scores))),
      ];
      if (perSession) {
        for (const s of scored) {
          parts.push(
            "",
            `${s.id} (${s.items} items):`,
            "",
            formatReplayScores(s.scores),
          );
        }
      }
      if (skipped.length) parts.push("", `Skipped: ${skipped.join(", ")}`);
      const text = parts.join("\n");
      // eslint-disable-next-line no-console
      console.log(text);
      if (process.env.CONTEXT_REPLAY_OUT) {
        writeFileSync(process.env.CONTEXT_REPLAY_OUT, `${text}\n`);
      }
    },
    30 * 60_000,
  );
});
