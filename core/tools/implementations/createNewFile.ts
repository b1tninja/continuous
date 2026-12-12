import {
  absoluteLocalUri,
  inferResolvedUriFromRelativePath,
  isOutsideDirs,
} from "../../util/ideUtils";
import { outsideWriteNote } from "./outsideNote";

import { ToolImpl } from ".";
import { throwIfFileIsSecurityConcern } from "../../indexing/ignore";
import {
  checkpointHoldsSecret,
  MAX_CHECKPOINT_FILE_BYTES,
  utf8ByteLength,
} from "../../util/checkpoints";
import { ContinueError, ContinueErrorReason } from "../../util/errors";
import { BuiltInToolNames } from "../builtIn";
import { getCleanUriPath, getUriPathBasename } from "../../util/uri";
import { getBooleanArg, getStringArg } from "../parseArgs";
import {
  newProblems,
  newProblemsItem,
  PROBLEMS_WAIT_MS,
} from "../problemsReport";

/**
 * An absolute path (or one whose drive colon is percent-encoded, `c%3A/...`)
 * that points outside every workspace folder, or undefined. Without the
 * outside-workspace option such a path used to be joined onto the first
 * folder as if it were relative, `C:/repo/c:/elsewhere/a.ts`, and the write
 * failed with "EINVAL: invalid argument, mkdir" (14 times in one week).
 */
export function outsideAbsolutePath(
  filepath: string,
  dirs: readonly string[],
): string | undefined {
  let text = filepath.trim();
  if (/^[a-zA-Z]%3A/i.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch {
      return undefined;
    }
  }
  const uri = absoluteLocalUri(text);
  return uri && dirs.length && isOutsideDirs(uri, dirs) ? uri : undefined;
}

/**
 * Creating a file that exists. In the owner's sessions this was 110 of 1,779
 * calls: 89 of the files were ones the agent had created earlier in the same
 * session, and 70 times the next step was a shell command that deleted the
 * file so the call could be sent again. Saying how to replace it stops that
 * detour, which also skipped the checkpoint a tool write takes.
 */
export function fileExistsMessage(filepath: string): string {
  return `File ${filepath} already exists, so nothing was written. To change part of it, use your find-and-replace edit tool (${BuiltInToolNames.MultiEdit} or ${BuiltInToolNames.SingleFindAndReplace}), which is preferred. To replace all of its content, set overwrite to true in the ${BuiltInToolNames.CreateNewFile} call. Do not delete it with a terminal command first.`;
}

/**
 * An overwrite is undone from the checkpoint the turn takes before it
 * (callToolById's snapshotBeforeEdit). The checkpoint skips a file at or
 * past its size limit and a secret-looking file (util/checkpoints.ts), so
 * replacing one of those whole could not be undone: refused, with the way
 * that can.
 */
async function throwIfOverwriteCannotBeUndone(
  filepath: string,
  uri: string,
  extras: Parameters<ToolImpl>[1],
): Promise<void> {
  const why = checkpointHoldsSecret(uri)
    ? "it looks like a secret file, which checkpoints do not copy"
    : utf8ByteLength(await extras.ide.readFile(uri)) >=
        MAX_CHECKPOINT_FILE_BYTES
      ? `it is larger than the ${MAX_CHECKPOINT_FILE_BYTES} bytes a checkpoint holds`
      : undefined;
  if (!why) return;
  throw new ContinueError(
    ContinueErrorReason.Unspecified,
    `Not overwritten: replacing all of ${filepath} could not be undone, because ${why}. Nothing was written. Change it with ${BuiltInToolNames.SingleFindAndReplace} instead.`,
  );
}

export const createNewFileImpl: ToolImpl = async (args, extras) => {
  const filepath = getStringArg(args, "filepath");
  // Contents sent as a JSON value are the file: written indented, not on one line
  const contents =
    typeof args?.contents === "object" && args.contents !== null
      ? JSON.stringify(args.contents, null, 2)
      : getStringArg(args, "contents", true);
  const append = getBooleanArg(args, "append") === true;
  const overwrite = getBooleanArg(args, "overwrite") === true;
  if (append && overwrite) {
    throw new ContinueError(
      ContinueErrorReason.Unspecified,
      "append and overwrite cannot both be set: append adds to the end of the file, overwrite replaces all of it. Set one.",
    );
  }

  if (!extras.allowOutsideWorkspace) {
    const dirs =
      extras.workspaceDirs ?? (await extras.ide.getWorkspaceDirs?.()) ?? [];
    if (outsideAbsolutePath(filepath, dirs)) {
      throw new ContinueError(
        ContinueErrorReason.PathResolutionFailed,
        `${filepath} is outside the workspace, and files outside it can't be written at this permission level. Use a path relative to the workspace, or ask the user to allow edits outside it.`,
      );
    }
  }

  const resolvedFileUri = await inferResolvedUriFromRelativePath(
    filepath,
    extras.ide,
    undefined,
    { allowOutside: extras.allowOutsideWorkspace },
  );
  if (resolvedFileUri) {
    if (!extras.allowSecretFiles) {
      throwIfFileIsSecurityConcern(getCleanUriPath(resolvedFileUri));
    }
    const exists = await extras.ide.fileExists(resolvedFileUri);
    if (exists && !append && !overwrite) {
      throw new ContinueError(
        ContinueErrorReason.FileAlreadyExists,
        fileExistsMessage(filepath),
      );
    }
    if (append && !exists) {
      throw new ContinueError(
        ContinueErrorReason.FileNotFound,
        `File ${filepath} does not exist yet. Create it first, without append.`,
      );
    }
    if (exists && overwrite) {
      await throwIfOverwriteCannotBeUndone(filepath, resolvedFileUri, extras);
    }
    const before = append ? await extras.ide.readFile(resolvedFileUri) : "";
    await extras.ide.writeFile(resolvedFileUri, before + contents);
    // Shown so the person can see it, never focused: they may be typing
    await extras.ide.openFile(resolvedFileUri, { preserveFocus: true });
    await extras.ide.saveFile(resolvedFileUri);
    if (extras.codeBaseIndexer) {
      void extras.codeBaseIndexer?.refreshCodebaseIndexFiles([resolvedFileUri]);
    }
    // A new file has no earlier problems, so whatever is reported is new
    const problems = await extras.ide
      .waitForProblems?.(resolvedFileUri, PROBLEMS_WAIT_MS)
      .catch(() => []);
    const problemsItem = newProblemsItem(
      filepath,
      newProblems([], problems ?? []),
    );
    return [
      {
        name: getUriPathBasename(resolvedFileUri),
        description: getCleanUriPath(resolvedFileUri),
        content: [
          append
            ? "Added to the file"
            : exists
              ? "File overwritten: it now holds exactly the new contents"
              : "File created successfuly",
          await outsideWriteNote(extras, resolvedFileUri),
        ]
          .filter(Boolean)
          .join("\n"),
        uri: {
          type: "file",
          value: resolvedFileUri,
        },
      },
      ...(problemsItem ? [problemsItem] : []),
    ];
  } else {
    throw new ContinueError(
      ContinueErrorReason.PathResolutionFailed,
      "Failed to resolve path",
    );
  }
};
