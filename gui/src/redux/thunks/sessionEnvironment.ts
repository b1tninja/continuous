import { isDateNotice, withNotices } from "core/util/environmentMessages";
import { localDayOf } from "core/util/environmentUpdate";
import { IIdeMessenger } from "../../context/IdeMessenger";
import {
  setEnvironmentOff,
  setSessionEnvironment,
} from "../slices/sessionSlice";
import type { AppDispatch, RootState } from "../store";
import { buildChatRequest } from "../util/buildChatRequest";
import { environmentInUse } from "../util/environmentInUse";

/**
 * The session core was last asked about from this webview. One value, not
 * one per session, on purpose: core freezes the terminal executor's shell
 * for the session it was last asked about, and that freeze is one per core
 * process (core/util/environmentSession.ts, setSessionTerminalShell). A
 * session that sends after another one was asked about must ask again, so
 * the executor runs with its shell; a set of sessions already asked would
 * leave the other session's shell in force. Keying it by session belongs
 * with a freeze keyed by session in core.
 */
let askedFor: string | undefined;

/** For tests: forget which session was asked about. */
export function resetSessionEnvironmentFreeze(): void {
  askedFor = undefined;
}

/**
 * Whether the session still has to ask core: once per session, answered or
 * not, so a request that needs nothing does not wait at all.
 */
export function needsSessionEnvironment(state: RootState): boolean {
  return askedFor !== state.session.id;
}

/**
 * Makes sure the session has its environment before a request is built
 * (plans/research/env-disclosure-master-plan.md 3.3, 3.6 and 3.7, ENV13,
 * ENV14 and ENV33). A new session asks core to gather it once; a session
 * that has one (a resumed session) sends it back once, so core freezes the
 * terminal executor and says whether the workspace folders or the shell
 * changed (a change notice then waits for the next user message). When core
 * says the disclosure is off, the session's requests are built as before
 * it. When core cannot answer, the session goes without it. A plain
 * function, not a thunk, so it adds no actions of its own to a turn.
 */
export async function ensureSessionEnvironment(
  getState: () => RootState,
  dispatch: AppDispatch,
  ideMessenger: IIdeMessenger,
): Promise<void> {
  const session = getState().session;
  if (askedFor === session.id) return;
  askedFor = session.id;
  try {
    const result = await ideMessenger.request("environment/session", {
      saved: session.environment,
    });
    if (result.status !== "success" || !result.content) return;
    // The person may have switched sessions while core was gathering
    if (getState().session.id !== session.id) return;
    const answer = result.content;
    if ("off" in answer) {
      dispatch(setEnvironmentOff(answer.source));
      return;
    }
    if (getState().session.environmentOff) {
      dispatch(setEnvironmentOff(undefined));
    }
    // A resumed session comes back as it was unless its folder or shell changed
    if (JSON.stringify(answer) !== JSON.stringify(session.environment)) {
      dispatch(setSessionEnvironment(answer));
    }
  } catch {
    // No environment: the request is built without it
  }
}

/**
 * Records the notices of the request about to be built, on its newest user
 * message: a change notice core left pending (another folder or shell on
 * resume), and a date notice when the person's local day has moved on since
 * the session started (or since its last date notice). They are saved with
 * the session, so they stay on that message in every later request (ENV32,
 * ENV33). Returns whether one was added.
 */
export function recordEnvironmentNotices(
  getState: () => RootState,
  dispatch: AppDispatch,
  today: string = localDayOf(),
  /** For tests: the request's user messages, instead of building it. */
  turns?: number,
): boolean {
  const env = environmentInUse(getState().session);
  if (!env?.snapshot?.localDay) return false;
  const before = env.notices ?? [];
  const dated = before.filter(isDateNotice);
  const last = dated.length
    ? dated[dated.length - 1].localDay
    : env.snapshot.localDay;
  if (today <= last && !env.pendingUpdate) return false;
  let userTurns: number;
  try {
    userTurns = turns ?? buildChatRequest(getState()).userTurns;
  } catch {
    return false;
  }
  const next = withNotices(
    env.snapshot,
    before,
    userTurns,
    today,
    env.pendingUpdate,
  );
  if (next.notices === before) return false;
  dispatch(
    setSessionEnvironment({
      ...env,
      notices: [...next.notices],
      pendingUpdate: next.placedChange ? undefined : env.pendingUpdate,
    }),
  );
  return true;
}

/** The date notice alone: `recordEnvironmentNotices` under its first name. */
export const recordDateNotice = recordEnvironmentNotices;
