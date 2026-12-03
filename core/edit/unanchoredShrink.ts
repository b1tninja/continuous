/**
 * Guard for the edit tool's `changes` payload. The tool applies `changes` to an
 * existing file, and text without a placeholder for the unchanged parts is a
 * replacement of the whole file. When a model sends only a snippet that way,
 * a long file silently shrinks to the snippet.
 */

/** Files shorter than this many lines are never refused: a rewrite is plausible. */
export const SHRINK_GUARD_MIN_FILE_LINES = 40;

/** A payload at least this fraction of the file's size is taken as a full rewrite. */
export const SHRINK_GUARD_MIN_RATIO = 0.5;

// A comment line holding "... existing code ..." (the shape the lazy-apply step
// recognises), so a spread such as `[...a, ...b]` does not count.
const PLACEHOLDER_LINE =
  /^\s*(?:\{?\s*\/\/|\{?\s*\/\*|#|--|;|<!--|\*|%|')[^\n]*\.{3}\s*\S.*?\s*\.{3}/;

function countLines(text: string): number {
  return text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n").length;
}

export function hasPlaceholder(changes: string): boolean {
  return changes.split(/\r?\n/).some((line) => PLACEHOLDER_LINE.test(line));
}

/**
 * Returns an error message when `changes` has no placeholder and would
 * replace a long file with a much shorter text; otherwise undefined.
 */
export function refuseUnanchoredShrink(
  filepath: string,
  existingContent: string,
  changes: string,
): string | undefined {
  const fileLines = countLines(existingContent);
  if (fileLines < SHRINK_GUARD_MIN_FILE_LINES) return undefined;
  if (hasPlaceholder(changes)) return undefined;
  const changeLines = countLines(changes);
  if (changeLines >= fileLines * SHRINK_GUARD_MIN_RATIO) return undefined;
  return (
    `Refused: \`changes\` has ${changeLines} lines and no placeholder for the unchanged parts, ` +
    `so it would replace all ${fileLines} lines of ${filepath} and the rest of the file would be lost. ` +
    `Nothing was changed. Mark each unchanged section with a placeholder such as "// ... existing code ...", ` +
    `or use the find-and-replace tool for a small change.`
  );
}
