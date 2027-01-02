import type { Session, ToastType } from "../index.js";

import { commandsOf, owedCommandsOf } from "./commandOutputStore.js";
import {
  damagedSessionNotice,
  newerSessionNotice,
  type HistoryManager,
} from "./history.js";
import type { SessionHistoryRange } from "./sessionRange.js";

/** What `history/loadOpen` answers. */
export interface OpenedSession {
  session: Session;
  rev: string | null;
  from: number;
}

/**
 * `history/loadOpen`: opens a session for the chat and tells the person
 * what `history/load` tells about a damaged file or one from a newer build.
 */
export function openSessionForChat(
  manager: HistoryManager,
  sessionId: string,
  showToast: (type: ToastType, message: string) => unknown,
): OpenedSession {
  const liveCommands = new Set(
    [...owedCommandsOf(sessionId), ...commandsOf(sessionId)].map(
      (c) => c.toolCallId,
    ),
  );
  const { session, rev, from, damaged, newerFormat } = manager.loadOpen(
    sessionId,
    { liveCommands },
  );
  const notice = damaged
    ? damagedSessionNotice(damaged)
    : newerFormat
      ? newerSessionNotice(newerFormat)
      : undefined;
  if (notice) {
    console.warn(notice);
    void showToast("warning", notice);
  }
  return { session, rev, from };
}

/** `history/loadRange`: the items of a range, or with `find` its matches. */
export function readRangeForChat(
  manager: HistoryManager,
  data: {
    id: string;
    from: number;
    to: number;
    expect?: unknown;
    find?: unknown;
  },
): SessionHistoryRange | Promise<SessionHistoryRange> {
  const { id, from, to, expect, find } = data;
  return find === undefined
    ? manager.loadRange(id, from, to, expect)
    : manager.findInRange(id, from, to, expect, find);
}
