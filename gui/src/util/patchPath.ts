import { findUriInDirs, pathToUriPathSegment } from "core/util/uri";
import { inferResolvedUriFromRelativePath } from "core/util/ideUtils";
import type { IDE } from "core";

/**
 * JetBrains answers getGitRootPath with what git prints, a plain path, where
 * VS Code answers with a URI.
 */
function folderUri(folder: string): string {
  if (folder.includes("://")) return folder;
  // "//server/share": the server is the URI's host
  return folder.startsWith("//")
    ? `file:${folder.split("/").map(encodeURIComponent).join("/")}`
    : `file:///${pathToUriPathSegment(folder)}`;
}

/** JetBrains names an open file "file://C:/...", where "C:" reads as a host. */
function withDrivePath(uri: string): string {
  return uri.replace(/^file:\/\/(?=[a-zA-Z]:)/, "file:///");
}

/**
 * The file's name in its git repository (the workspace folder when it is in
 * none), or null when it is outside both: a patch names files relative to
 * where `git apply` is run.
 */
export async function patchPath(
  ide: IDE,
  file: { fileUri?: string; relativePath?: string },
): Promise<string | null> {
  const dirs = await ide.getWorkspaceDirs();
  const named =
    file.fileUri ||
    (file.relativePath
      ? // An absolute path stays the file it names, so that one outside the
        // workspace is refused below, not mapped into it
        await inferResolvedUriFromRelativePath(file.relativePath, ide, dirs, {
          allowOutside: true,
        })
      : undefined);
  if (!named) return null;
  const uri = withDrivePath(named);

  const gitRoot = await ide.getGitRootPath(uri.slice(0, uri.lastIndexOf("/")));
  // Windows names folders without regard to case
  const caseInsensitive = navigator.userAgent.includes("Windows");
  const gitRoots = gitRoot ? [folderUri(gitRoot)] : [];
  for (const roots of [gitRoots, dirs.map(withDrivePath)]) {
    const found = findUriInDirs(uri, roots, { caseInsensitive });
    if (found.foundInDir && found.relativePathOrBasename) {
      return found.relativePathOrBasename;
    }
  }
  return null;
}
