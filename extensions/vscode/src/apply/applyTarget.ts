import * as URI from "uri-js";

/** The document an apply started on, and its version at that moment. */
export interface DocumentStamp {
  uri: string;
  version: number;
  /** The text at that moment. Lets a version bump that left the text alone pass. */
  text?: string;
}

/**
 * True when the document is gone, a different file, or has been edited since
 * the stamp. A tab switch is a different uri; keystrokes bump the version.
 */
export function documentChanged(
  captured: DocumentStamp,
  current: DocumentStamp | undefined,
): boolean {
  if (!current || current.version !== captured.version) {
    return true;
  }
  if (current.uri === captured.uri) {
    return false;
  }
  try {
    return !URI.equal(current.uri, captured.uri);
  } catch {
    return true;
  }
}

/**
 * The stamp to carry on with, or undefined when the document really changed.
 * The version moves for reasons that leave the text alone (a formatter or
 * save action that changed nothing, an undo that cancels a redo, the editor
 * reloading the file from disk), and refusing those blocked every edit to
 * the file for good. When the text is the same the stamp adopts the new
 * version; a different file or different text is still a change.
 */
export function reconcileStamp(
  captured: DocumentStamp,
  current: DocumentStamp | undefined,
): DocumentStamp | undefined {
  if (!documentChanged(captured, current)) {
    return captured;
  }
  if (
    current &&
    captured.text !== undefined &&
    current.text === captured.text &&
    !documentChanged({ ...captured, version: current.version }, current)
  ) {
    return { ...captured, version: current.version };
  }
  return undefined;
}

const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;

/** True for a path like `C:\dir\file` or `C:/dir/file` (not a URI). */
export function isWindowsDrivePath(filepath: string): boolean {
  return WINDOWS_DRIVE_PATH.test(filepath);
}

/**
 * Compares two Windows paths the way the file system does: slash direction
 * and drive-letter case do not matter. VS Code reports `c:\dir`; callers may
 * send `C:\dir` or `C:/dir`.
 */
export function windowsPathsEqual(a: string, b: string): boolean {
  if (!isWindowsDrivePath(a) || !isWindowsDrivePath(b)) {
    return false;
  }
  const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  return norm(a) === norm(b);
}

/**
 * The filesystem path a `file:` URI names, or undefined for anything else
 * (another scheme, or a UNC host, which the callers compare as before).
 * The drive letter's case and its encoded colon do not matter: VS Code
 * writes a document as `file:///c%3A/dir/a.md`, and `absoluteLocalUri`
 * builds `file:///C:/dir/a.md` for the same file, so the two spellings
 * must give the same path.
 */
export function pathOfFileUri(uri: string): string | undefined {
  if (!/^file:/i.test(uri)) {
    return undefined;
  }
  try {
    const url = new URL(uri);
    if (url.host) {
      return undefined;
    }
    const decoded = decodeURIComponent(url.pathname);
    return /^\/[A-Za-z]:[\\/]/.test(decoded) ? decoded.slice(1) : decoded;
  } catch {
    return undefined;
  }
}

/** Whether an open editor is the file `filepath` names (a URI or a filesystem path). */
export function editorMatchesFilepath(
  editor: { uri: string; fsPath: string },
  filepath: string,
): boolean {
  if (editor.uri === filepath || editor.fsPath === filepath) {
    return true;
  }
  if (windowsPathsEqual(editor.fsPath, filepath)) {
    return true;
  }
  // A file outside the workspace arrives as the URI `absoluteLocalUri`
  // builds, which spells the drive differently from the open document's.
  const named = pathOfFileUri(filepath);
  if (
    named !== undefined &&
    (editor.fsPath === named || windowsPathsEqual(editor.fsPath, named))
  ) {
    return true;
  }
  try {
    return URI.equal(editor.uri, filepath);
  } catch {
    return false;
  }
}
