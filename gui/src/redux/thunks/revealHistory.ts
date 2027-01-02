import { useSyncExternalStore } from "react";
import { unloadedEnd } from "core/util/unloadedHistory";
import { withSession } from "../sessions/scope";
import type { AppThunk } from "../sessions/thunkType";
import {
  EARLIER_NOT_LOADED,
  loadUnloaded,
  startForItem,
  tellNotLoaded,
} from "./unloadedHistory";

/**
 * Bringing one message of a chat into view, such as a search hit. The chat
 * may not be mounted yet when it is asked for, so the request waits here.
 */
export interface RevealRequest {
  sessionId: string;
  index: number;
  seq: number;
}

let pending: RevealRequest | undefined;
let seq = 0;
/** The newest jump asked for. An older one that ends later is dropped. */
let latest = 0;
/** The session whose history a jump from History is loading. */
let loadingFor: string | undefined;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

function set(next: RevealRequest | undefined) {
  pending = next;
  changed();
}

function setLoading(sessionId: string | undefined) {
  if (loadingFor === sessionId) return;
  loadingFor = sessionId;
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function pendingReveal(): RevealRequest | undefined {
  return pending;
}

export function usePendingReveal(): RevealRequest | undefined {
  return useSyncExternalStore(subscribe, pendingReveal, pendingReveal);
}

const loadingSession = () => loadingFor;

/** True while the history around a search hit of this chat is loading. */
export function useRevealLoading(sessionId: string): boolean {
  return (
    useSyncExternalStore(subscribe, loadingSession, loadingSession) ===
    sessionId
  );
}

export function revealDone(request: RevealRequest): void {
  if (pending === request) set(undefined);
}

/** Starts a jump: whatever an earlier one would still show is dropped. */
function beginJump(): number {
  latest++;
  if (pending || loadingFor !== undefined) {
    pending = undefined;
    loadingFor = undefined;
    changed();
  }
  return latest;
}

/**
 * Opens the conversation at message `index` when that message lies in the
 * part left on disk: the history from there on is loaded and the chat
 * scrolls to it. A message already shown leaves the chat as it opens. Of
 * two jumps asked for one after the other, only the later one lands.
 */
export function revealSearchHit(
  sessionId: string,
  index: number,
): AppThunk<Promise<boolean>> {
  return withSession(sessionId, async (dispatch, getState, extra) => {
    const { history } = getState().session;
    if (!Number.isInteger(index) || index < 0) return false;
    const jump = beginJump();
    if (index >= unloadedEnd(history)) return false;
    setLoading(sessionId);
    try {
      await loadUnloaded(
        dispatch,
        getState,
        extra.ideMessenger,
        startForItem(history, index),
      );
    } catch (error) {
      if (jump !== latest) return false;
      setLoading(undefined);
      tellNotLoaded(
        extra.ideMessenger,
        error,
        "The chat opened at its latest messages.",
      );
      return false;
    }
    if (jump !== latest) return false;
    loadingFor = undefined;
    set({ sessionId, index, seq: ++seq });
    return true;
  });
}

/**
 * Loads the history from message `index` of the chat on screen and brings
 * that message into view. Throws when it cannot be loaded. False when a
 * later jump took its place.
 */
export function revealEarlierMessage(
  index: number,
): AppThunk<Promise<boolean>> {
  return (dispatch, getState) => {
    const sessionId = getState().session.id;
    const jump = beginJump();
    return dispatch(
      withSession(sessionId, async (d, now, { ideMessenger }) => {
        const { history } = now().session;
        await loadUnloaded(d, now, ideMessenger, startForItem(history, index));
        if (index < unloadedEnd(now().session.history)) {
          throw new Error(EARLIER_NOT_LOADED);
        }
        if (jump !== latest) return false;
        set({ sessionId, index, seq: ++seq });
        return true;
      }),
    );
  };
}
