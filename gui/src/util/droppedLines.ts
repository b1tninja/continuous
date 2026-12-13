/**
 * Lines an edit added that the editor's save actions then removed.
 *
 * Saving runs the person's save actions: organize imports removes an import
 * nothing uses yet, a formatter rewrites quotes and commas. The tool result
 * used to say "Successfully edited" or show a formatting diff the model had
 * to read closely; an added line that is simply gone is a different thing,
 * and the model should be told so, with the lines.
 */

type EditLike = { new_string?: unknown };

/** Every `new_string` the tool call carried: one edit, or the edits list. */
export function newStringsOf(args: unknown): string[] {
  if (!args || typeof args !== "object") return [];
  const a = args as EditLike & { edits?: unknown };
  const out: string[] = [];
  if (typeof a.new_string === "string") out.push(a.new_string);
  if (Array.isArray(a.edits)) {
    for (const e of a.edits as EditLike[]) {
      if (e && typeof e.new_string === "string") out.push(e.new_string);
    }
  }
  return out;
}

/**
 * The non-blank lines (trimmed) of the added text that appear nowhere in the
 * saved file, in order and without repeats. A line is compared trimmed, so a
 * re-indent is not a loss. Empty when nothing was lost.
 */
export function droppedLines(
  newStrings: readonly string[],
  savedContent: string,
): string[] {
  const kept = new Set(savedContent.split(/\r?\n/).map((l) => l.trim()));
  const dropped: string[] = [];
  for (const text of newStrings) {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line && !kept.has(line) && !dropped.includes(line)) {
        dropped.push(line);
      }
    }
  }
  return dropped;
}

/** How many lines the note quotes. */
const MAX_QUOTED = 5;

/**
 * The note for the tool result, or undefined when every added line is still
 * in the saved file.
 */
export function droppedLinesNote(
  newStrings: readonly string[],
  savedContent: string,
): string | undefined {
  const dropped = droppedLines(newStrings, savedContent);
  if (!dropped.length) return undefined;
  const shown = dropped
    .slice(0, MAX_QUOTED)
    .map((l) => `  ${l}`)
    .join("\n");
  const more =
    dropped.length > MAX_QUOTED
      ? `\n  ... and ${dropped.length - MAX_QUOTED} more`
      : "";
  return `Warning: after the edit was applied, the editor's save actions changed the file, and ${dropped.length === 1 ? "this line you added no longer appears" : `these ${dropped.length} lines you added no longer appear`} in it as written:\n${shown}${more}\nThe usual cause is organize imports removing an import that nothing uses yet, or a formatter rewriting the line. Read the file to see what it holds now. When you add an import, add the code that uses it in the same edit.`;
}
