import type { ChatHistoryItem } from "core";
import { unloadedEnd } from "core/util/unloadedHistory";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { announce } from "../../components/a11y/announcer";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import {
  revealDone,
  usePendingReveal,
  useRevealLoading,
} from "../../redux/thunks/revealHistory";
import {
  EARLIER_NOT_LOADED,
  earlierChunkStart,
  hiddenMessageCount,
  loadEarlierHistory,
} from "../../redux/thunks/unloadedHistory";

export interface EarlierMessagesState {
  /** History index of the first item shown; 0 when all are. */
  end: number;
  hidden: number;
  loading: boolean;
  error?: string;
  /** Loads the chunk before what is shown. */
  loadMore: () => void;
  loadAll: () => void;
  /** True when one more chunk is all that is left. */
  lastChunk: boolean;
}

/**
 * The part of the open chat that was left on disk, and loading it. `pause`
 * stops following the latest reply, so that what is shown stays in place
 * also when it did not fill the view.
 */
export function useEarlierMessages(
  history: readonly ChatHistoryItem[],
  pause?: () => void,
): EarlierMessagesState {
  const dispatch = useAppDispatch();
  const sessionId = useAppSelector((state) => state.session.id);
  const [status, setStatus] = useState<{
    sessionId: string;
    loading: boolean;
    error?: string;
  }>({ sessionId, loading: false });
  const busy = useRef<string | undefined>(undefined);

  const { end, hidden, start } = useMemo(() => {
    const end = unloadedEnd(history);
    return end
      ? {
          end,
          hidden: hiddenMessageCount(history, end),
          start: earlierChunkStart(history, end),
        }
      : { end: 0, hidden: 0, start: 0 };
  }, [history]);

  const load = useCallback(
    (from: number) => {
      if (busy.current === sessionId) return;
      busy.current = sessionId;
      pause?.();
      setStatus({ sessionId, loading: true });
      dispatch(loadEarlierHistory(from)).then(
        () => {
          busy.current = undefined;
          setStatus({ sessionId, loading: false });
        },
        (error: unknown) => {
          busy.current = undefined;
          setStatus({
            sessionId,
            loading: false,
            error:
              error instanceof Error && error.message
                ? error.message
                : EARLIER_NOT_LOADED,
          });
        },
      );
    },
    [dispatch, sessionId, pause],
  );
  const loadMore = useCallback(() => load(start), [load, start]);
  const loadAll = useCallback(() => load(0), [load]);
  const mine = status.sessionId === sessionId;
  const jumping = useRevealLoading(sessionId);
  return {
    end,
    hidden,
    loading: (mine && status.loading) || jumping,
    error: mine ? status.error : undefined,
    loadMore,
    loadAll,
    lastChunk: start === 0,
  };
}

export function hiddenText(hidden: number): string {
  return `${hidden.toLocaleString("en-US")} earlier ${hidden === 1 ? "message" : "messages"} hidden`;
}

export const EARLIER_BUTTON =
  "cursor-pointer rounded border border-solid border-border bg-transparent px-2 py-0.5 text-xs text-foreground hover:bg-input disabled:cursor-default disabled:opacity-60";
const BUTTON = EARLIER_BUTTON;

/** One control above the transcript for everything left on disk. */
export function EarlierMessages({ state }: { state: EarlierMessagesState }) {
  if (!state.end) return null;
  return (
    <div
      data-testid="earlier-messages"
      className="find-widget-skip mx-2 my-2 flex flex-col items-center gap-1 text-xs text-description"
    >
      <div className="flex flex-wrap items-center justify-center gap-2">
        <span role="status">
          {state.loading
            ? "Loading earlier messages…"
            : hiddenText(state.hidden)}
        </span>
        <button
          type="button"
          className={BUTTON}
          disabled={state.loading}
          onClick={state.loadMore}
        >
          {state.error ? "Try again" : "Load earlier messages"}
        </button>
        {!state.lastChunk && (
          <button
            type="button"
            className={BUTTON}
            disabled={state.loading}
            onClick={state.loadAll}
          >
            Load all
          </button>
        )}
      </div>
      {state.error && (
        <div role="alert" className="text-center text-error">
          {state.error}
        </div>
      )}
    </div>
  );
}

/**
 * Below the transcript while the messages around a search hit load: the
 * control at the top of the chat is out of view then.
 */
export function RevealLoading() {
  const sessionId = useAppSelector((state) => state.session.id);
  const loading = useRevealLoading(sessionId);
  useEffect(() => {
    if (loading) announce("Loading the search result");
  }, [loading]);
  if (!loading) return null;
  return (
    <div className="relative h-0 shrink-0">
      <div
        data-testid="reveal-loading"
        className="absolute right-3 bottom-1 z-10 rounded border border-solid border-border bg-background px-2 py-1 text-xs text-foreground shadow-md"
      >
        Loading the search result…
      </div>
    </div>
  );
}

/**
 * The transcript row a search hit asked for, once this chat shows it.
 * `pause` stops following the latest reply so the view can move up.
 */
export function useRevealRow(
  historyIndexOfRow: readonly number[],
  pause: () => void,
) {
  const sessionId = useAppSelector((state) => state.session.id);
  const request = usePendingReveal();
  const mine = request?.sessionId === sessionId ? request : undefined;
  const row = mine
    ? historyIndexOfRow.findIndex((index) => index >= mine.index)
    : -1;
  const seq = mine?.seq;
  useEffect(() => {
    if (!mine) return;
    if (row < 0) {
      revealDone(mine);
      return;
    }
    pause();
    announce("Showing the search result");
  }, [mine, row, pause]);
  const reveal = useMemo(
    () => (seq !== undefined && row >= 0 ? { row, seq } : undefined),
    [row, seq],
  );
  const onRevealed = useCallback(() => {
    if (mine) revealDone(mine);
  }, [mine]);
  return { reveal, onRevealed };
}
