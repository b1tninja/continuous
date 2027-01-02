import type { ChatHistoryItem } from "core";
import {
  isFindableRole,
  unloadedMatcher,
  type UnloadedFind,
} from "core/util/unloadedFind";
import { handleOf, unloadedEnd } from "core/util/unloadedHistory";
import { withSession } from "../sessions/scope";
import type { AppThunk } from "../sessions/thunkType";
import { EARLIER_NOT_LOADED, reasonOf } from "./unloadedHistory";

export interface EarlierMatches {
  /** The hidden prefix that was searched ends here. */
  end: number;
  /** History indexes of the matching messages, oldest first. */
  matches: number[];
}

/** The text typed in an editor's document. */
function editorText(node: unknown): string {
  const n = node as { text?: unknown; content?: unknown } | undefined;
  if (!n || typeof n !== "object") return "";
  if (typeof n.text === "string") return n.text;
  if (!Array.isArray(n.content)) return "";
  const inline = n.content.every((c) => !Array.isArray(c?.content));
  return n.content.map(editorText).join(inline ? "" : "\n");
}

/**
 * What the chat shows of a message. A person's message is shown as typed,
 * which can be shorter than what was sent (a slash command).
 */
function shownText(item: ChatHistoryItem): unknown {
  if (item.message.role === "user" && item.editorState) {
    const typed = editorText(item.editorState);
    if (typed.trim()) return typed;
  }
  return item.message.content;
}

/**
 * Which messages of the hidden prefix of the chat on screen hold `find`.
 * Core searches the ones left on disk and sends back only where they are;
 * the ones already here are searched here. Nothing is loaded. Undefined
 * when core cannot search them. Throws when they cannot be read.
 */
export function findInEarlier(
  find: UnloadedFind,
): AppThunk<Promise<EarlierMatches | undefined>> {
  return (dispatch, getState) => {
    const sessionId = getState().session.id;
    return dispatch(
      withSession(sessionId, async (_d, now, { ideMessenger }) => {
        const { history } = now().session;
        const end = unloadedEnd(history);
        const holds = unloadedMatcher(find);
        const matches: number[] = [];
        const expect = history.slice(0, end).map((item, i) => {
          if (!isFindableRole(item.message.role)) return null;
          if (!item.historyUnloaded) {
            if (holds(shownText(item))) matches.push(i);
            return null;
          }
          const handle = handleOf(item);
          if (!handle) throw new Error(EARLIER_NOT_LOADED);
          return handle;
        });
        if (!expect.some(Boolean)) return { end, matches };

        let result;
        try {
          result = await ideMessenger.request("history/loadRange", {
            id: sessionId,
            from: 0,
            to: end,
            expect,
            find,
          });
        } catch (error) {
          throw new Error(reasonOf(error));
        }
        if (result.status !== "success") {
          throw new Error(reasonOf(result.error));
        }
        const found = result.content?.found;
        if (!found) return undefined;
        if (found.query !== find.query || !Array.isArray(found.matches)) {
          throw new Error(EARLIER_NOT_LOADED);
        }
        for (const i of found.matches) {
          if (Number.isInteger(i) && expect[i]) matches.push(i);
        }
        matches.sort((a, b) => a - b);
        return { end, matches };
      }),
    );
  };
}
