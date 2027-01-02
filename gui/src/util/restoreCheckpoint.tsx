import {
  applyRestore,
  confirmedRestore,
  planRestore,
  previewRestore,
  pruneCheckpointsFrom,
  restoreErrorText,
  RestoreItem,
  restoreItemReason,
} from "core/util/checkpoints";
import { findUriInDirs } from "core/util/uri";
import { useContext } from "react";
import { useStore } from "react-redux";
import ConfirmationDialog from "../components/dialogs/ConfirmationDialog";
import { IdeMessengerContext } from "../context/IdeMessenger";
import { useAppDispatch } from "../redux/hooks";
import { withSession } from "../redux/sessions/scope";
import { setCheckpoints } from "../redux/slices/sessionSlice";
import { setDialogMessage, setShowDialog } from "../redux/slices/uiSlice";
import { RootState } from "../redux/store";

const ACTION_LABELS: Record<RestoreItem["action"], string> = {
  restore: "Restore",
  recreate: "Recreate (deleted since)",
  delete: "Delete (created by the agent)",
  unrestorable: "Cannot restore, left as is",
};

type History = RootState["session"]["history"];

/** User message ids in conversation order; the "turns" checkpoints belong to. */
export function getTurnOrder(history: History): string[] {
  return history
    .filter((item) => item.message.role === "user")
    .map((item) => item.message.id);
}

/** The turn (user message id) that the message at `index` belongs to. */
export function findTurnIdForIndex(
  history: History,
  index: number,
): string | undefined {
  for (let i = index; i >= 0; i--) {
    if (history[i]?.message.role === "user") {
      return history[i].message.id;
    }
  }
  return undefined;
}

function shownName(uri: string, workspaceDirs: string[]): string {
  try {
    return findUriInDirs(uri, workspaceDirs).relativePathOrBasename;
  } catch {
    return uri;
  }
}

export function describeRestoreItems(
  items: RestoreItem[],
  workspaceDirs: string[],
): string {
  return items
    .map((item) => {
      const line = `${ACTION_LABELS[item.action]}: ${shownName(item.uri, workspaceDirs)}`;
      return item.action === "unrestorable"
        ? `${line}\nWhy: ${restoreItemReason(item)}.`
        : line;
    })
    .join("\n");
}

/** What to do about files that have no copy to go back to. */
function otherWayBack(items: RestoreItem[]): string {
  const lost = items.filter(
    (i) => i.action === "unrestorable" && i.readError === undefined,
  ).length;
  if (lost === 0) return "";
  return lost === 1
    ? "To undo the changes to a file that has no copy, use version control such as Git, or edit the file yourself."
    : "To undo the changes to files that have no copy, use version control such as Git, or edit the files yourself.";
}

/** The whole text of the restore preview. */
export function restorePreviewText(
  items: RestoreItem[],
  workspaceDirs: string[],
): string {
  return [
    restorePreviewLead(items),
    describeRestoreItems(items, workspaceDirs),
    otherWayBack(items),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** What is said after a restore that left files it was meant to put back. */
export function describeRestoreFailures(
  failed: { uri: string; error: string }[],
  restored: number,
  workspaceDirs: string[],
): { title: string; text: string } {
  const one = failed.length === 1;
  const lead =
    restored === 0
      ? `${one ? "This file" : "These files"} could not be put back:`
      : `${restored} ${restored === 1 ? "file was" : "files were"} restored. ${one ? "This one was" : "These were"} not:`;
  const list = failed
    .map(
      (f) => `${shownName(f.uri, workspaceDirs)}: ${restoreErrorText(f.error)}`,
    )
    .join("\n");
  const next = one
    ? "Its copy is kept. Fix the problem and restore again."
    : "Their copies are kept. Fix the problem and restore again.";
  return {
    title:
      restored === 0
        ? "No files were restored"
        : "Some files were not restored",
    text: `${lead}\n\n${list}\n\n${next}`,
  };
}

/** Whether the preview has nothing it can put back. */
export function nothingRestorable(items: RestoreItem[]): boolean {
  return items.length > 0 && items.every((i) => i.action === "unrestorable");
}

/** What the restore preview says above its list of files. */
export function restorePreviewLead(items: RestoreItem[]): string {
  if (!nothingRestorable(items)) {
    return "Files will be put back to how they were before this turn. Later changes to them are lost. Changes made by terminal commands are not tracked.";
  }
  const one = items.length === 1;
  const which = one
    ? "The file changed since this turn cannot be restored"
    : `None of the ${items.length} files changed since this turn can be restored`;
  const unread = items.every((i) => i.snapshot.skipped === "unreadable");
  const why = items.some((i) => i.readError !== undefined)
    ? " right now."
    : unread
      ? one
        ? ": no checkpoint of it could be taken."
        : ": no checkpoint of any of them could be taken."
      : one
        ? ": no copy of it is kept."
        : ": no copy of any of them is kept.";
  return `${which}${why} ${one ? "It stays" : "They stay"} as ${one ? "it is" : "they are"}.`;
}

/**
 * Returns a function that rewinds files to their state before the given turn,
 * after the user confirms the list of files that will change.
 */
export function useRestoreCheckpoint() {
  const dispatch = useAppDispatch();
  const ideMessenger = useContext(IdeMessengerContext);
  const store = useStore<RootState>();

  function showDialog(props: Parameters<typeof ConfirmationDialog>[0]) {
    dispatch(setDialogMessage(<ConfirmationDialog {...props} />));
    dispatch(setShowDialog(true));
  }

  function tell(title: string, text: string) {
    showDialog({
      title,
      text,
      hideCancelButton: true,
      confirmText: "OK",
      onConfirm: () => {},
    });
  }

  const failedOutright = (e: unknown) =>
    tell(
      "Cannot restore files",
      `The restore stopped with an error: ${restoreErrorText(e)}. Try again.`,
    );

  /** The session the preview was opened in, while it is still on screen. */
  const shownSession = (id: string) => {
    const { session } = store.getState();
    if (session.id !== id) {
      tell(
        "Restore files",
        "Another chat is open now, so nothing was restored. Go back to that chat and restore again.",
      );
      return undefined;
    }
    if (session.isStreaming) {
      tell(
        "Restore files",
        "A reply is still streaming. Restore again when it finishes.",
      );
      return undefined;
    }
    return session;
  };

  async function confirmRestore(
    sessionId: string,
    turnId: string,
    shown: RestoreItem[],
    workspaceDirs: string[],
  ) {
    // The dialog closes itself after this starts, and would close any other
    await Promise.resolve();
    // The dialog can stay open while the agent or the person keeps
    // editing. Read the session again and rebuild the plan, instead of
    // applying the list captured when the dialog opened.
    const fresh = shownSession(sessionId);
    if (!fresh) return;
    const ide = ideMessenger.ide;
    const freshOrder = getTurnOrder(fresh.history);
    const freshItems = await previewRestore(
      ide,
      planRestore(fresh.checkpoints, freshOrder, turnId),
    );
    if (!shownSession(sessionId)) return;
    const { apply, heldBack, keep } = confirmedRestore(shown, freshItems);
    const result = await applyRestore(ide, apply);
    for (const f of result.failed) keep.add(f.uri);
    // Pruned in the session that owns them, wherever the person is by now
    dispatch(
      withSession(sessionId, (d, getState) => {
        d(
          setCheckpoints(
            pruneCheckpointsFrom(
              getState().session.checkpoints,
              freshOrder,
              turnId,
              keep,
            ),
          ),
        );
      }),
    );
    const failed = [...result.failed, ...heldBack];
    if (failed.length) {
      const { title, text } = describeRestoreFailures(
        failed,
        result.restored.length + result.deleted.length,
        workspaceDirs,
      );
      tell(title, text);
    }
  }

  return async function restoreToTurn(turnId: string) {
    if (store.getState().session.isStreaming) {
      return;
    }
    try {
      const ide = ideMessenger.ide;
      const { id, checkpoints, history } = store.getState().session;
      const turnOrder = getTurnOrder(history);
      const items = await previewRestore(
        ide,
        planRestore(checkpoints, turnOrder, turnId),
      );
      if (items.length === 0) {
        tell(
          "Restore files",
          "No files need to change. They already match their state before this turn.",
        );
        return;
      }
      const workspaceDirs = await ide.getWorkspaceDirs().catch(() => []);
      const text = restorePreviewText(items, workspaceDirs);
      if (nothingRestorable(items)) {
        tell("Cannot restore files", text);
        return;
      }
      showDialog({
        title: "Restore to here?",
        text,
        confirmText: "Restore",
        onConfirm: () => {
          confirmRestore(id, turnId, items, workspaceDirs).catch(
            failedOutright,
          );
        },
      });
    } catch (e) {
      failedOutright(e);
    }
  };
}
