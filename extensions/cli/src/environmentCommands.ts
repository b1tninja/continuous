import type { SessionEnvironment } from "core/index.js";
import { runningCommandInfos } from "core/util/environmentEditor.js";
import type { EnvironmentNotice } from "core/util/environmentMessages.js";
import {
  CLI_COMMANDS_ADVICE,
  turnContextNotices,
} from "core/util/environmentTurn.js";
import { localDayOf } from "core/util/environmentUpdate.js";

import { backgroundJobService } from "./services/BackgroundJobService.js";

/**
 * The terminal agent's per-turn context (core/util/environmentTurn.ts): the
 * background jobs it started that are still running, told on a message the
 * person typed when their set changed since it was last told, then once
 * "No commands you started are still running." after the last one ends. The
 * command text is the agent's own, cut at 120 characters and sanitised by the
 * renderer; no output is ever included (CheckBackgroundJob reads it). The
 * terminal agent has no editor, so it never sends an editor block.
 */

/** Sessions that told the model their running jobs in this process. */
const toldThisProcess = new Set<string>();

/** For tests. */
export function resetCommandsMemory(): void {
  toldThisProcess.clear();
}

interface HistoryItemLike {
  message: { role: string };
  conversationSummary?: string;
}

/** Whether the request answers a message the person typed (not a tool result). */
export function isFreshUserTurn(history: readonly HistoryItemLike[]): boolean {
  return history.at(-1)?.message.role === "user";
}

function summarisedTurns(history: readonly HistoryItemLike[]): number {
  let at = -1;
  history.forEach((item, i) => {
    if (item.conversationSummary !== undefined) at = i;
  });
  if (at < 0) return 0;
  return history.slice(0, at + 1).filter((h) => h.message.role === "user")
    .length;
}

export interface RunningJob {
  id: string;
  command: string;
  startTime: Date;
}

/**
 * Adds a commands notice to `env` on the newest user message when the set of
 * running background jobs is not the one last told. Returns whether it did.
 */
export function noteRunningCommands(
  env: SessionEnvironment,
  history: readonly HistoryItemLike[],
  options: {
    sessionId?: string;
    surface?: Parameters<typeof runningCommandInfos>[2];
    jobs?: readonly RunningJob[];
    now?: number;
    /** The person's turns before `history` (sentHistory.ts). */
    userTurnBase?: number;
  } = {},
): boolean {
  if (!isFreshUserTurn(history)) return false;
  const surface = options.surface ?? "cli";
  const now = options.now ?? Date.now();
  const jobs = options.jobs ?? backgroundJobService.getRunningJobs();
  const commands = runningCommandInfos(
    jobs.map((j) => ({
      id: j.id,
      command: j.command,
      startedAt: j.startTime.getTime(),
    })),
    env,
    surface,
  );
  if (!commands) return false;
  const base = options.userTurnBase;
  // Numbered as the notices are: the person's turns of the whole history
  const userTurn =
    base === undefined
      ? history.filter((h) => h.message.role === "user").length - 1
      : base +
        history.filter(
          (h) =>
            h.message.role === "user" && h.conversationSummary === undefined,
        ).length -
        1;
  const key = options.sessionId ?? "";
  const fromTurn = toldThisProcess.has(key)
    ? (base ?? summarisedTurns(history))
    : userTurn;
  toldThisProcess.add(key);
  const before: readonly EnvironmentNotice[] = env.notices ?? [];
  const add = turnContextNotices({
    notices: before,
    userTurn,
    fromTurn,
    commands,
    now,
    localDay: localDayOf(new Date(now)),
    advice: CLI_COMMANDS_ADVICE,
  });
  if (add.length === 0) return false;
  env.notices = [...before, ...add];
  return true;
}
