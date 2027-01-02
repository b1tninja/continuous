import { findUriInDirs } from "../util/uri";

const isUri = (value: string) => /^[a-zA-Z][a-zA-Z0-9+.-]+:\/\//.test(value);

/**
 * A test for "this indexed path lies in `directory`". URIs are compared the
 * way the retrieval pipelines compare them: `file:///c%3A/x` and
 * `file:///C:/x` are one folder, and `file:///app` does not hold
 * `file:///app2/a.ts`.
 */
export function directoryFilter(directory: string): (path: string) => boolean {
  const base = directory.replace(/[\\/]+$/, "");
  const answers = new Map<string, boolean>();

  const test = (path: string): boolean => {
    if (isUri(directory) && isUri(path)) {
      try {
        return findUriInDirs(path, [directory]).foundInDir !== null;
      } catch {
        // Not a usable URI: compare the text below
      }
    }
    return (
      path === base ||
      path.startsWith(`${base}/`) ||
      path.startsWith(`${base}\\`)
    );
  };

  return (path) => {
    let inside = answers.get(path);
    if (inside === undefined) {
      inside = test(path);
      answers.set(path, inside);
    }
    return inside;
  };
}
