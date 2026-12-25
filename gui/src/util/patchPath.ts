import { findUriInDirs } from "core/util/uri";
import { inferResolvedUriFromRelativePath } from "core/util/ideUtils";
import type { IDE } from "core";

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
  const uri =
    file.fileUri ||
    (file.relativePath
      ? // An absolute path stays the file it names, so that one outside the
        // workspace is refused below, not mapped into it
        await inferResolvedUriFromRelativePath(file.relativePath, ide, dirs, {
          allowOutside: true,
        })
      : undefined);
  if (!uri) return null;

  const gitRoot = await ide.getGitRootPath(uri.slice(0, uri.lastIndexOf("/")));
  // Windows names folders without regard to case
  const caseInsensitive = navigator.userAgent.includes("Windows");
  for (const roots of [gitRoot ? [gitRoot] : [], dirs]) {
    const found = findUriInDirs(uri, roots, { caseInsensitive });
    if (found.foundInDir && found.relativePathOrBasename) {
      return found.relativePathOrBasename;
    }
  }
  return null;
}
