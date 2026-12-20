import { useEffect, useRef, useState } from "react";
import { useStore } from "react-redux";
import { useAppSelector } from "../../../../redux/hooks";
import type { RootState } from "../../../../redux/store";
import {
  activityKey,
  describeActivity,
  selectActivityInput,
  type StreamActivity,
} from "../../../../util/streamActivity";
import { announce } from "../../../a11y/announcer";

/**
 * The line's numbers are read on this tick, not on every streamed batch: a
 * long tool call grows the history twenty times a second, and the line needs
 * a few updates a second at most. A phase change shows at once.
 */
export const ACTIVITY_TICK_MS = 500;
/** A screen reader hears at most one phase change in this time (politely). */
export const ANNOUNCE_EVERY_MS = 5_000;

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Says the phase politely when it changes, never more than once per
 * ANNOUNCE_EVERY_MS; a change that comes sooner is said when the time is up,
 * if it is still the phase then. The first phase of a turn is not said:
 * "Assistant is responding" (useChatAnnouncements) already was.
 */
function useAnnouncePhase(announcement: string) {
  // When something was last said; nothing has been yet
  const lastAt = useRef(-Infinity);
  const started = useRef(false);
  const said = useRef("");
  const current = useRef(announcement);
  current.current = announcement;

  useEffect(() => {
    if (!started.current) {
      // The line's first phase is not said
      started.current = true;
      said.current = announcement;
      return;
    }
    if (!announcement || announcement === said.current) return;
    const say = () => {
      if (current.current !== announcement) return;
      said.current = announcement;
      lastAt.current = Date.now();
      announce(announcement, "polite");
    };
    const wait = lastAt.current + ANNOUNCE_EVERY_MS - Date.now();
    if (wait <= 0) {
      say();
      return;
    }
    const id = setTimeout(say, wait);
    return () => clearTimeout(id);
  }, [announcement]);
}

/** What the agent is doing now, for the toolbar above the input. */
export function useStreamActivity(): StreamActivity {
  const store = useStore<RootState>();
  const now = useNow(ACTIVITY_TICK_MS);
  // Re-renders on a phase change; the numbers follow the tick, which also
  // ends a retry wait on time
  const key = useAppSelector((state) =>
    activityKey(selectActivityInput(state), now),
  );

  const since = useRef({ key, at: Date.now() });
  if (since.current.key !== key) since.current = { key, at: Date.now() };

  const activity = describeActivity(
    selectActivityInput(store.getState()),
    Math.max(now, since.current.at),
    since.current.at,
  );
  useAnnouncePhase(activity.announcement);
  return activity;
}
