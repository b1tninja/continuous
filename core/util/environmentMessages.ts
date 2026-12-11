/**
 * Where the rendered environment goes in a conversation, shared by the CLI
 * and the IDE (plans/research/env-disclosure-master-plan.md, sections 3.4 and
 * 3.7, rows ENV12, ENV14 and ENV32):
 *
 * - the first-message block goes on the first user message, built once from
 *   the frozen snapshot, so it never changes during the session;
 * - a date notice is recorded the first time a request is built on a later
 *   local day, against the user message that was newest then, and from then
 *   on it rides on that same message in every request. Earlier bytes never
 *   change: a notice only ever lands on the newest message, and stays there.
 *
 * Pure: the caller keeps the notices with the session.
 */
import type { EnvironmentSnapshot } from "./environmentPrompt";
import { renderEnvironmentUpdate } from "./environmentUpdate";

/** One notice, kept with the session on the user message it was added to. */
export interface EnvironmentNotice {
  /** Which user message carries it, counted from 0 over the user messages. */
  userTurn: number;
  /** The local day it was added on (for a date notice: the day it announced). */
  localDay: string;
  text: string;
  /**
   * `date` (absent in older sessions): the local day changed. `change`: the
   * session continues in another folder or with another terminal shell
   * (core/util/environmentResume.ts). `editor` and `commands`: the editor's
   * state and the commands still running when the person sent the message
   * (core/util/environmentTurn.ts).
   */
  kind?: "date" | "change" | "editor" | "commands";
  /** `editor` and `commands`: what was told, to compare the next state with. */
  key?: string;
  /** `editor`: the open tabs told (detail `full`), when they were. */
  tabsKey?: string;
  /** `editor` and `commands`: the id of the message it was recorded for. */
  messageId?: string;
}

/** A date notice (older sessions saved them without a kind). */
export function isDateNotice(n: EnvironmentNotice): boolean {
  return n.kind === undefined || n.kind === "date";
}

/**
 * The notices with the ones this request adds, on the newest of its
 * `userTurns` user messages: a pending `change` notice, and a date notice when
 * `today` is later than the day the last date notice (or the snapshot)
 * announced. A message that already carries a notice was sent with it, so it
 * keeps its bytes and nothing is added: `placedChange` then says the change
 * is still pending. The same array comes back when nothing changed.
 */
export function withNotices(
  snapshot: EnvironmentSnapshot,
  notices: readonly EnvironmentNotice[],
  userTurns: number,
  today: string,
  change?: string,
): { notices: readonly EnvironmentNotice[]; placedChange: boolean } {
  const unchanged = { notices, placedChange: false };
  if (userTurns < 1) return unchanged;
  const userTurn = userTurns - 1;
  // A message already carrying a notice keeps its bytes; the next one gets it
  if (notices.some((n) => n.userTurn >= userTurn)) return unchanged;
  const add: EnvironmentNotice[] = [];
  if (change) {
    add.push({ userTurn, localDay: today, text: change, kind: "change" });
  }
  const dated = notices.filter(isDateNotice);
  const last = dated.length
    ? dated[dated.length - 1].localDay
    : snapshot.localDay;
  if (today > last) {
    const text = renderEnvironmentUpdate(snapshot, { localDay: today });
    if (text) add.push({ userTurn, localDay: today, text });
  }
  if (add.length === 0) return unchanged;
  return { notices: [...notices, ...add], placedChange: !!change };
}

/**
 * The notices with a date notice added when `today` is later than the day
 * the last date notice (or the snapshot) announced; the same array when
 * nothing changed. `userTurns` is how many user messages the request has.
 */
export function withDateNotice(
  snapshot: EnvironmentSnapshot,
  notices: readonly EnvironmentNotice[],
  userTurns: number,
  today: string,
): readonly EnvironmentNotice[] {
  return withNotices(snapshot, notices, userTurns, today).notices;
}

/**
 * Adds `firstBlock` to the first user message and each notice to its user
 * message, through `edit`, which returns a new message (the input is not
 * changed). `edit` decides where the text goes (before or after the content).
 *
 * `removed` is a user message that is not sent (an old turn removed with
 * "Choose what to keep"): it still counts as a turn, so the notices keep
 * their places, but what it would carry goes to the next user message that is
 * sent: the first-message block, each change notice and the last date notice.
 * Its editor and command notices are not carried: they are told again.
 */
export function placeEnvironment<M>(
  messages: readonly M[],
  isUser: (m: M) => boolean,
  edit: (m: M, add: { first?: string; notices: string[] }) => M,
  firstBlock: string | undefined,
  notices: readonly EnvironmentNotice[] = [],
  removed: (m: M) => boolean = () => false,
): M[] {
  let turn = -1;
  let carried: { first?: string; notices: EnvironmentNotice[] } = {
    notices: [],
  };
  return messages.map((m) => {
    if (!isUser(m)) return m;
    turn++;
    const first =
      carried.first ?? (turn === 0 && firstBlock ? firstBlock : undefined);
    const here = [
      ...carried.notices,
      ...notices.filter((n) => n.userTurn === turn),
    ];
    if (removed(m)) {
      const lastDate = here.filter(isDateNotice).at(-1);
      carried = {
        first,
        notices: here.filter((n) => n.kind === "change" || n === lastDate),
      };
      return m;
    }
    carried = { notices: [] };
    return first || here.length
      ? edit(m, { first, notices: here.map((n) => n.text) })
      : m;
  });
}

/** `text` before a message's content: a string, or a first text part. */
export function withLeadingText<C>(content: C, text: string): C {
  if (!text) return content;
  if (typeof content === "string") {
    return (content ? `${text}\n\n${content}` : text) as C;
  }
  if (Array.isArray(content)) return [{ type: "text", text }, ...content] as C;
  return content;
}

/** `text` after a message's content: a string, or a last text part. */
export function withTrailingText<C>(content: C, text: string): C {
  if (!text) return content;
  if (typeof content === "string") {
    return (content ? `${content}\n\n${text}` : text) as C;
  }
  if (Array.isArray(content)) return [...content, { type: "text", text }] as C;
  return content;
}
