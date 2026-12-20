import { BaseSessionMetadata } from "core";

export const parseDate = (date: string): Date => {
  let dateObj = new Date(date);
  if (isNaN(dateObj.getTime())) {
    dateObj = new Date(parseInt(date));
  }
  return dateObj;
};

/**
 * What the person is told when core refuses to archive or restore a session,
 * or the request fails: why, what stayed as it was, and what to do next.
 */
export function archiveFailureNotice(
  title: string,
  archived: boolean,
  error: unknown,
  where: "history" | "tab",
): string {
  // unwrap() throws RTK's serialized error, a plain object with a message
  const message = (error as { message?: unknown } | undefined)?.message;
  const reason = typeof message === "string" ? message : String(error);
  const name = `“${title || "Untitled session"}”`;
  if (!archived) {
    return `${name} could not be restored: ${reason}. It is still in the Archived group; try Restore again, or check that the session still exists in the Trash.`;
  }
  return where === "tab"
    ? `${name} could not be archived: ${reason}. The tab is still open and the chat is not archived; try again, or open History to check that the chat still exists.`
    : `${name} could not be archived: ${reason}. It is still in the list; try Archive again, or reopen History if the list is out of date.`;
}

export interface SessionGroup {
  label: string;
  sessions: BaseSessionMetadata[];
}

export const groupSessionsByDate = (
  sessions: BaseSessionMetadata[],
): SessionGroup[] => {
  const yesterday = new Date(Date.now() - 1000 * 60 * 60 * 24);
  const lastWeek = new Date(Date.now() - 1000 * 60 * 60 * 24 * 7);
  const lastMonth = new Date(Date.now() - 1000 * 60 * 60 * 24 * 30);

  const groups: SessionGroup[] = [];

  const todaySessions = sessions.filter(
    (session) => parseDate(session.dateCreated) > yesterday,
  );
  const weekSessions = sessions.filter((session) => {
    const date = parseDate(session.dateCreated);
    return date <= yesterday && date > lastWeek;
  });
  const monthSessions = sessions.filter((session) => {
    const date = parseDate(session.dateCreated);
    return date <= lastWeek && date > lastMonth;
  });
  const olderSessions = sessions.filter(
    (session) => parseDate(session.dateCreated) <= lastMonth,
  );

  if (todaySessions.length > 0)
    groups.push({ label: "Today", sessions: todaySessions });
  if (weekSessions.length > 0)
    groups.push({ label: "This Week", sessions: weekSessions });
  if (monthSessions.length > 0)
    groups.push({ label: "This Month", sessions: monthSessions });
  if (olderSessions.length > 0)
    groups.push({ label: "Older", sessions: olderSessions });

  return groups;
};

/**
 * Sessions the person archived, apart from the rest, each in the order given.
 * Archiving only hides a session from the date groups: its file is kept.
 * Core's flag (`archived` on the list entry) decides; `legacyArchivedIds` is
 * the webview's own list from before core kept the flag, shown the same
 * until it is moved to core (migrateArchivedSessions).
 */
export function splitArchivedSessions(
  sessions: BaseSessionMetadata[],
  legacyArchivedIds?: Record<string, number>,
): { active: BaseSessionMetadata[]; archived: BaseSessionMetadata[] } {
  const active: BaseSessionMetadata[] = [];
  const archived: BaseSessionMetadata[] = [];
  for (const session of sessions) {
    const isArchived =
      session.archived !== undefined ||
      legacyArchivedIds?.[session.sessionId] !== undefined;
    (isArchived ? archived : active).push(session);
  }
  return { active, archived };
}

/** How the History list is ordered within its groups. */
export enum HistorySort {
  Recent = "recent",
  Title = "title",
  Messages = "messages",
}

/** True when the person pinned the session. */
export const isPinned = (session: BaseSessionMetadata): boolean =>
  session.pinned !== undefined;

/**
 * The sessions in the order asked for, as a new list (the input is not
 * changed). Ties keep their order in the input, so a stable newest-first
 * input stays newest-first within equal titles or counts.
 */
export function sortSessions(
  sessions: BaseSessionMetadata[],
  sort: HistorySort,
): BaseSessionMetadata[] {
  const indexed = sessions.map((session, index) => ({ session, index }));
  const compare = (a: BaseSessionMetadata, b: BaseSessionMetadata): number => {
    switch (sort) {
      case HistorySort.Title:
        return a.title.localeCompare(b.title, undefined, {
          sensitivity: "base",
          numeric: true,
        });
      case HistorySort.Messages:
        return (b.messageCount ?? 0) - (a.messageCount ?? 0);
      case HistorySort.Recent:
      default:
        return (
          parseDate(b.dateCreated).getTime() -
          parseDate(a.dateCreated).getTime()
        );
    }
  };
  return indexed
    .sort((x, y) => compare(x.session, y.session) || x.index - y.index)
    .map(({ session }) => session);
}

/**
 * Pinned sessions apart from the rest, the most recently pinned first; the
 * rest keep the order given.
 */
export function splitPinnedSessions(sessions: BaseSessionMetadata[]): {
  pinned: BaseSessionMetadata[];
  rest: BaseSessionMetadata[];
} {
  const pinned = sessions
    .map((session, index) => ({ session, index }))
    .filter(({ session }) => isPinned(session))
    .sort(
      (a, b) =>
        (b.session.pinned ?? 0) - (a.session.pinned ?? 0) || a.index - b.index,
    )
    .map(({ session }) => session);
  return { pinned, rest: sessions.filter((s) => !isPinned(s)) };
}
