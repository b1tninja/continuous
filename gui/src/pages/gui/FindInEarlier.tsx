import {
  UNLOADED_FIND_MAX_CHARS,
  UNLOADED_FIND_MIN_CHARS,
} from "core/util/unloadedFind";
import { useEffect, useRef, useState } from "react";
import type { FindQuery } from "../../components/find/FindWidget";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import {
  findInEarlier,
  type EarlierMatches,
} from "../../redux/thunks/findInUnloaded";
import { revealEarlierMessage } from "../../redux/thunks/revealHistory";
import { reasonOf } from "../../redux/thunks/unloadedHistory";
import {
  EARLIER_BUTTON,
  hiddenText,
  type EarlierMessagesState,
} from "./EarlierMessages";

const SCOPE =
  "Searches the text of earlier messages, not tool output. Load all at the top of the chat to search everything.";

interface Searched {
  /** Session and query this answers. */
  key: string;
  found?: EarlierMatches;
  /** Core cannot search them. */
  unsupported?: true;
  error?: string;
}

export function earlierMatchesText(n: number): string {
  return `${n.toLocaleString("en-US")} earlier ${n === 1 ? "match" : "matches"}`;
}

/**
 * In the find widget: how many earlier messages hold the query, found
 * without loading them. Going to one loads the chat from there on, the
 * newest match first. With no query it offers to load them all.
 */
export function FindInEarlier({
  state,
  query,
}: {
  state: EarlierMessagesState;
  query: FindQuery;
}) {
  const dispatch = useAppDispatch();
  const sessionId = useAppSelector((s) => s.session.id);
  const { term, caseSensitive } = query;
  const searchable =
    term.trim().length >= UNLOADED_FIND_MIN_CHARS &&
    term.length <= UNLOADED_FIND_MAX_CHARS;
  const key = JSON.stringify([sessionId, term, caseSensitive]);
  const [searched, setSearched] = useState<Searched>();
  const [attempt, setAttempt] = useState(0);
  const [going, setGoing] = useState(false);
  const [goError, setGoError] = useState<string>();
  const last = useRef<Searched | undefined>(undefined);
  const { end } = state;

  useEffect(() => {
    if (!searchable || !end) return;
    // What was found still holds for the part that is left hidden
    const known = last.current;
    if (known?.key === key && known.found && known.found.end >= end) return;
    let current = true;
    const answer = (next: Searched) => {
      if (!current) return;
      last.current = next;
      setSearched(next);
    };
    last.current = undefined;
    setSearched(undefined);
    setGoError(undefined);
    dispatch(findInEarlier({ query: term, caseSensitive })).then(
      (found) => answer(found ? { key, found } : { key, unsupported: true }),
      (error: unknown) => answer({ key, error: reasonOf(error) }),
    );
    return () => {
      current = false;
    };
  }, [dispatch, key, term, caseSensitive, searchable, end, attempt]);

  if (!end) return null;
  const className = `${EARLIER_BUTTON} whitespace-nowrap`;
  const mine = searchable && searched?.key === key ? searched : undefined;

  if (!searchable || mine?.unsupported) {
    return (
      <button
        type="button"
        data-testid="find-in-earlier"
        className={className}
        disabled={state.loading}
        title={
          state.error ??
          `${hiddenText(state.hidden)}. Load them to search them too.`
        }
        onClick={state.loadAll}
      >
        {state.loading
          ? "Loading…"
          : state.error
            ? "Could not load. Try again"
            : "Search earlier messages"}
      </button>
    );
  }

  if (!mine) {
    return (
      <span
        data-testid="find-in-earlier"
        className="text-xs whitespace-nowrap text-description"
      >
        Searching earlier…
      </span>
    );
  }

  if (!mine.found) {
    return (
      <button
        type="button"
        data-testid="find-in-earlier"
        className={className}
        title={mine.error}
        onClick={() => setAttempt((n) => n + 1)}
      >
        Could not search. Try again
      </button>
    );
  }

  const matches = mine.found.matches.filter((i) => i < end);
  if (!matches.length) {
    return (
      <span
        data-testid="find-in-earlier"
        className="text-xs whitespace-nowrap text-description"
        title={SCOPE}
      >
        No earlier matches
      </span>
    );
  }

  const go = () => {
    setGoing(true);
    setGoError(undefined);
    dispatch(revealEarlierMessage(matches[matches.length - 1])).then(
      () => setGoing(false),
      (error: unknown) => {
        setGoing(false);
        setGoError(reasonOf(error));
      },
    );
  };
  return (
    <button
      type="button"
      data-testid="find-in-earlier"
      data-find-more=""
      className={className}
      disabled={going || state.loading}
      title={goError ?? `Go to the newest earlier match. ${SCOPE}`}
      onClick={go}
    >
      {going
        ? "Loading…"
        : goError
          ? "Could not load. Try again"
          : earlierMatchesText(matches.length)}
    </button>
  );
}
