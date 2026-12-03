import { refuseUnanchoredShrink } from "core/edit/unanchoredShrink";
import { ContinueError, ContinueErrorReason } from "core/util/errors";
import {
  resolveRelativePathInDir,
  uniqueOpenFileInWorkspace,
} from "core/util/ideUtils";
import { v4 as uuid } from "uuid";
import { applyForEditTool } from "../../redux/thunks/handleApplyStateUpdate";
import { allowOutsideWorkspaceOf } from "../outsideEdits";
import { ClientToolImpl } from "./callClientTool";
import { withFileLockUntilClosed } from "./lockedEdit";

export const editToolImpl: ClientToolImpl = async (
  args,
  toolCallId,
  extras,
) => {
  if (!args.filepath || !args.changes) {
    throw new Error(
      "`filepath` and `changes` arguments are required to edit an existing file.",
    );
  }
  let filepath = args.filepath;
  if (filepath.startsWith("./")) {
    filepath = filepath.slice(2);
  }

  // The outside-paths check is off: a path outside the workspace is a target
  const allowOutside = allowOutsideWorkspaceOf(extras.getState?.());
  let firstUriMatch = await resolveRelativePathInDir(
    filepath,
    extras.ideMessenger.ide,
    undefined,
    { allowOutside },
  );

  if (!firstUriMatch) {
    firstUriMatch = await uniqueOpenFileInWorkspace(
      filepath,
      extras.ideMessenger.ide,
    );
  }

  if (!firstUriMatch) {
    throw new ContinueError(
      ContinueErrorReason.FileNotFound,
      `${filepath} does not exist`,
    );
  }
  // A snippet with no placeholder would replace the whole file: refuse a long one
  let existing: string | undefined;
  try {
    existing = await extras.ideMessenger.ide.readFile(firstUriMatch);
  } catch {
    existing = undefined; // unreadable here: leave the check to the apply step
  }
  if (existing !== undefined) {
    const refusal = refuseUnanchoredShrink(filepath, existing, args.changes);
    if (refusal) {
      throw new Error(refusal);
    }
  }
  // One edit at a time per file, so two diffs never open on it together
  await withFileLockUntilClosed(firstUriMatch, toolCallId, extras, async () => {
    const streamId = uuid();
    void extras.dispatch(
      applyForEditTool({
        streamId,
        text: args.changes,
        toolCallId,
        filepath: firstUriMatch,
      }),
    );
  });

  return {
    respondImmediately: false,
    output: undefined, // no immediate output - output for edit tools should be added based on apply state coming in
  };
};
