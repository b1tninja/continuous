import type { ChatHistoryItem } from "core";
import {
  handleOf,
  hasUnloaded,
  sameHandle,
  unloadedEnd,
  unloadedInContext,
} from "core/util/unloadedHistory";
import type { IIdeMessenger } from "../../context/IdeMessenger";
import { withSession } from "../sessions/scope";
import type { AppThunk } from "../sessions/thunkType";
import {
  deleteMessage,
  fillHistoryRange,
  type ChatHistoryItemWithMessageId,
} from "../slices/sessionSlice";
import type { AppThunkDispatch, RootState } from "../store";
import { chatRequestNeedsHistory } from "../util/buildChatRequest";
import { prepareEarlierItems } from "../util/loadedHistory";

/**
 * Bringing back history that was left on disk when a large session opened
 * (core/util/unloadedHistory.ts). Whatever copies the history, or would
 * bring those items back into what the model is sent, loads them first.
 */

/** The most items one "Load earlier messages" brings back. */
export const EARLIER_CHUNK = 200;
/** A remainder shorter than this comes along with the chunk after it. */
const EARLIER_REMAINDER = 20;

export const EARLIER_NOT_LOADED = "Earlier messages could not be loaded.";

/** Reads the items the stubs in `[from, to)` stand for. */
async function readEarlier(
  messenger: IIdeMessenger,
  sessionId: string,
  history: readonly ChatHistoryItem[],
  from: number,
  to: number,
): Promise<{ items: ChatHistoryItem[]; keys: (string | null)[] }> {
  const slice = history.slice(from, to);
  const expect = slice.map((item) => {
    if (!item.historyUnloaded) return null;
    const handle = handleOf(item);
    if (!handle) throw new Error(EARLIER_NOT_LOADED);
    return handle;
  });
  let result;
  try {
    result = await messenger.request("history/loadRange", {
      id: sessionId,
      from,
      to,
      expect,
    });
  } catch (error) {
    throw new Error(reasonOf(error));
  }
  if (result.status !== "success") throw new Error(reasonOf(result.error));
  const range = result.content;
  if (
    !range ||
    range.from !== from ||
    !Array.isArray(range.items) ||
    range.items.length !== slice.length ||
    expect.some((handle, i) => {
      const item = range.items[i];
      return !!handle && (!item?.message || !!item.historyUnloaded);
    })
  ) {
    throw new Error(EARLIER_NOT_LOADED);
  }
  return { items: range.items, keys: expect.map((h) => h?.key ?? null) };
}

export function reasonOf(error: unknown): string {
  const text =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  if (!text) return EARLIER_NOT_LOADED;
  return text.startsWith(EARLIER_NOT_LOADED)
    ? text
    : `${EARLIER_NOT_LOADED} ${text}`;
}

/**
 * `history` with every stub filled, for a copy that leaves this session.
 * The store is not changed. Throws when an item cannot be read.
 */
export async function filledHistory<T extends ChatHistoryItem>(
  messenger: IIdeMessenger,
  sessionId: string,
  history: T[],
): Promise<T[]> {
  const end = unloadedEnd(history);
  if (end === 0) return history;
  const from = history.findIndex((item) => item.historyUnloaded);
  const { items } = await readEarlier(messenger, sessionId, history, from, end);
  const prepared = prepareEarlierItems(items);
  return history.map((item, i) =>
    item.historyUnloaded ? (prepared[i - from] as T) : item,
  );
}

const loading = new Map<string, Promise<void>>();

/**
 * Loads the stubs in `[from, to)` into the session `getState` reads, also
 * when that session leaves the screen meanwhile. Throws on failure.
 */
export async function loadUnloaded(
  dispatch: AppThunkDispatch,
  getState: () => RootState,
  messenger: IIdeMessenger,
  from = 0,
  to = Infinity,
): Promise<void> {
  const sessionId = getState().session.id;
  // One read at a time per session, so two callers do not read twice
  const before = loading.get(sessionId) ?? Promise.resolve();
  const run = before
    .catch(() => undefined)
    .then(async () => {
      const { session } = getState();
      if (session.id !== sessionId) throw new Error(EARLIER_NOT_LOADED);
      const history = session.history;
      const end = Math.min(to, unloadedEnd(history));
      let start = Math.max(0, from);
      while (start < end && !history[start].historyUnloaded) start++;
      if (start >= end) return;
      const read = await readEarlier(messenger, sessionId, history, start, end);
      dispatch(
        withSession(sessionId, (d, now) => {
          const current = now().session.history;
          // The session was closed, or opened again, while this was read
          const same = read.keys.every(
            (key, i) =>
              key === null ||
              !current[start + i]?.historyUnloaded ||
              sameHandle(current[start + i], history[start + i]),
          );
          if (!same) return;
          d(fillHistoryRange({ from: start, ...read }));
        }),
      );
    });
  loading.set(sessionId, run);
  try {
    await run;
  } finally {
    if (loading.get(sessionId) === run) loading.delete(sessionId);
  }
}

/** Loads every stub of the session; throws unless none is left. */
export async function loadWholeHistory(
  dispatch: AppThunkDispatch,
  getState: () => RootState,
  messenger: IIdeMessenger,
): Promise<void> {
  await loadUnloaded(dispatch, getState, messenger);
  if (hasUnloaded(getState().session.history)) {
    throw new Error(EARLIER_NOT_LOADED);
  }
}

/** Before a request is built: loads what it needs of the stubs. */
export async function loadHistoryForRequest(
  dispatch: AppThunkDispatch,
  getState: () => RootState,
  messenger: IIdeMessenger,
): Promise<void> {
  if (chatRequestNeedsHistory(getState())) {
    await loadWholeHistory(dispatch, getState, messenger);
  }
}

/**
 * Whether changing the history into `after` needs the stubs loaded first:
 * the change would expose one to the request builder.
 */
export function changeNeedsHistory(
  state: RootState,
  after: ChatHistoryItemWithMessageId[],
): boolean {
  if (!hasUnloaded(state.session.history)) return false;
  return unloadedInContext(after) || chatRequestNeedsHistory(state, after);
}

/** Whether cutting the history after `index` needs the stubs loaded. */
export function cutNeedsHistory(state: RootState, index: number): boolean {
  const { history } = state.session;
  if (index >= history.length || !hasUnloaded(history)) return false;
  return (
    index < unloadedEnd(history) ||
    changeNeedsHistory(state, history.slice(0, index + 1))
  );
}

export function withoutSummaryAt(
  history: ChatHistoryItemWithMessageId[],
  index: number,
): ChatHistoryItemWithMessageId[] {
  return history.map((item, i) =>
    i === index ? { ...item, conversationSummary: undefined } : item,
  );
}

/**
 * Runs `change` on the session on screen once the history it needs is
 * loaded. At once when nothing is needed. When loading fails, `change` does
 * not run and the person is told.
 */
export function afterLoadingHistory(
  needed: (state: RootState) => boolean,
  change: (dispatch: AppThunkDispatch) => void,
): AppThunk<Promise<boolean> | boolean> {
  return (dispatch, getState) => {
    if (!needed(getState())) {
      change(dispatch);
      return true;
    }
    return dispatch(
      withSession(getState().session.id, async (d, now, { ideMessenger }) => {
        try {
          await loadWholeHistory(d, now, ideMessenger);
        } catch (error) {
          tellNotLoaded(ideMessenger, error);
          return false;
        }
        change(d);
        return true;
      }),
    );
  };
}

/** Delete under a reply: that reply and the message before it. */
export function deleteMessageSafely(index: number) {
  return afterLoadingHistory(
    (state) => {
      const { history } = state.session;
      if (!hasUnloaded(history)) return false;
      const after = [...history];
      after.splice(index - 1, 2);
      return (
        index - 1 < unloadedEnd(history) || changeNeedsHistory(state, after)
      );
    },
    (d) => d(deleteMessage(index)),
  );
}

export function tellNotLoaded(
  messenger: IIdeMessenger,
  error: unknown,
  outcome = "The conversation was not changed.",
): void {
  messenger.post("showToast", ["error", `${reasonOf(error)} ${outcome}`]);
}

/**
 * Where the next "Load earlier messages" starts: at the previous summary
 * when that is near, else one chunk back, at the start of a turn.
 */
export function earlierChunkStart(
  history: readonly ChatHistoryItem[],
  end = unloadedEnd(history),
): number {
  const floor = Math.max(0, end - EARLIER_CHUNK);
  let start = floor;
  for (let i = end - 1; i >= floor; i--) {
    if (history[i].conversationSummary && end - i >= EARLIER_REMAINDER) {
      start = i;
      break;
    }
  }
  if (start === floor) {
    for (let i = floor; i < Math.min(end, floor + EARLIER_REMAINDER); i++) {
      if (history[i].message.role === "user") {
        start = i;
        break;
      }
    }
  }
  return startToShow(history, start);
}

/** `start`, or 0 when little or nothing hidden would be left before it. */
function startToShow(history: readonly ChatHistoryItem[], start: number) {
  if (start <= EARLIER_REMAINDER) return 0;
  return unloadedEnd(history.slice(0, start)) === 0 ? 0 : start;
}

/** Messages shown above an item the chat jumps to. */
export const CONTEXT_BEFORE_ITEM = 6;

/**
 * Where to load from so that item `index` is shown with its turn and a few
 * messages above it: at the start of a turn, when one is near.
 */
export function startForItem(
  history: readonly ChatHistoryItem[],
  index: number,
): number {
  const floor = Math.max(0, index - EARLIER_CHUNK);
  let start = Math.max(0, index);
  let above = 0;
  for (let i = start; i >= floor; i--) {
    start = i;
    const role = history[i]?.message.role;
    if (role === "user" && above >= CONTEXT_BEFORE_ITEM) break;
    if (i < index && (role === "user" || role === "assistant")) above++;
  }
  return startToShow(history, start);
}

/** How many messages the hidden prefix holds, as the transcript counts. */
export function hiddenMessageCount(
  history: readonly ChatHistoryItem[],
  end = unloadedEnd(history),
): number {
  let n = 0;
  for (let i = 0; i < end; i++) {
    const role = history[i].message.role;
    if (role === "user" || role === "assistant") n++;
  }
  return n || end;
}

/** The thunk form of `loadUnloaded`, for the session on screen. */
export function loadEarlierHistory(from = 0): AppThunk<Promise<void>> {
  return (dispatch, getState) =>
    dispatch(
      withSession(getState().session.id, (d, now, { ideMessenger }) =>
        loadUnloaded(d, now, ideMessenger, from),
      ),
    );
}
