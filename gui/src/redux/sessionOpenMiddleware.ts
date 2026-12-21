import type { Middleware } from "@reduxjs/toolkit";
import type { IIdeMessenger } from "../context/IdeMessenger";
import { pendingSavesSettled } from "./util/pendingSaves";
import { savesSettled } from "./util/sessionDelta";

/**
 * Tells core which session this window shows (history/open, history/close),
 * so a cleanup or a trash in another window leaves it alone however long ago
 * it was saved, and takes it up again once the window has moved on.
 *
 * One place for every path: a session is opened when it is the shown one and
 * has messages (a session without any is never saved, so core never hears of
 * it), and closed when another id replaces it, whichever action did that
 * (a load, a new session, a fork, an edit, the tab bar, an error page). The
 * close waits until the left session's last save has settled, and is dropped
 * when that session has been shown again in the meantime.
 */
export function sessionOpenMiddleware(ideMessenger: IIdeMessenger): Middleware {
  return (api) => (next) => {
    /** Sessions this window has told core are open */
    const opened = new Set<string>();
    /** Sessions whose close is waiting for their save */
    const closing = new Set<string>();
    let shownId: string | undefined = api.getState()?.session?.id;

    // A webview that reloads inside a core process that already ran one: what
    // the old webview opened stays open in core, and this one's `opened` set
    // starts empty. Ask core to drop them; the shown session is opened again
    // by the first action that finds it with messages.
    void Promise.resolve(
      ideMessenger.request("history/closeOthers", { keep: [] }),
    ).catch(() => {
      // they age out with the process
    });

    const closeWhenSaved = async (id: string) => {
      if (closing.has(id)) return;
      closing.add(id);
      try {
        await pendingSavesSettled(id);
        await savesSettled();
      } catch {
        // closed all the same
      }
      closing.delete(id);
      // Shown again while it waited: still open
      if (api.getState()?.session?.id === id || !opened.has(id)) return;
      opened.delete(id);
      void Promise.resolve(ideMessenger.request("history/close", { id })).catch(
        () => {
          // the lease ages out by itself
        },
      );
    };

    return (action) => {
      const result = next(action);
      const session = api.getState()?.session;
      const id: string | undefined = session?.id;
      if (id !== shownId) {
        const left = shownId;
        shownId = id;
        if (left && opened.has(left)) void closeWhenSaved(left);
      }
      if (id && session.history.length > 0 && !opened.has(id)) {
        opened.add(id);
        void Promise.resolve(
          ideMessenger.request("history/open", { id }),
        ).catch(() => {
          // the implicit mark of its next save still applies
        });
      }
      return result;
    };
  };
}
