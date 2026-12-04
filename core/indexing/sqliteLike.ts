/**
 * Turn a literal directory into a SQLite LIKE pattern that matches every path
 * below it. `%` and `_` in the directory (a folder called `my_app` is common)
 * are escaped so they match themselves. Use with `ESCAPE '\'`.
 */
export function sqliteLikePrefixPattern(directory: string): string {
  return `${directory.replace(/[\\%_]/g, "\\$&")}%`;
}

/** `path LIKE ? ESCAPE '\' OR path LIKE ? ESCAPE '\' ...` for `count` patterns. */
export function sqliteLikeClauses(column: string, count: number): string {
  return Array.from(
    { length: count },
    () => `${column} LIKE ? ESCAPE '\\'`,
  ).join(" OR ");
}
