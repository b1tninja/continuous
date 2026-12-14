import { EditOperation } from "../../tools/definitions/multiEdit";
import { ContinueError, ContinueErrorReason } from "../../util/errors";
import { validateSingleEdit } from "./findAndReplaceUtils";

/**
 * Reading a multi_edit call the way the model meant it. The tool takes an
 * `edits` array of objects, nested JSON that models often send in a nearby
 * shape: the array as a JSON string, one edit object instead of an array,
 * the single-edit fields at the top level (as single_find_and_replace takes
 * them), or a key spelled the way another tool spells it (oldString,
 * old_str). Each of those has one meaning, so it is read as that meaning and
 * named in `repairs`, rather than refused and left for the model to guess.
 * What has no one meaning (a string that is not JSON, an edit with no text
 * to find) is refused with the edit's index and the shape to send, filled
 * with the model's own values.
 */

type EditKey = "old_string" | "new_string" | "replace_all";

/** Other spellings of an edit's keys, read when the key itself is absent. */
const KEY_ALIASES: Record<EditKey, readonly string[]> = {
  old_string: ["oldString", "old_str", "old_text", "oldText", "old"],
  new_string: ["newString", "new_str", "new_text", "newText", "new"],
  replace_all: ["replaceAll"],
};

/** Longest value quoted back in a shape. */
const QUOTED_CHARS = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function quoted(value: unknown, placeholder: string): string {
  if (typeof value !== "string") return placeholder;
  const cut =
    value.length > QUOTED_CHARS ? `${value.slice(0, QUOTED_CHARS)}...` : value;
  return JSON.stringify(cut);
}

/** The shape an edit should have, with the model's own values where it gave them. */
export function editShape(edit: Record<string, unknown> | undefined): string {
  const e = edit ?? {};
  return `{"old_string": ${quoted(e.old_string, '"<exact text to replace>"')}, "new_string": ${quoted(e.new_string, '"<replacement text>"')}}`;
}

/** The whole call's shape, for an error about `edits` itself. */
function callShape(edits: Record<string, unknown>[]): string {
  const shown = edits.length ? edits.slice(0, 2) : [undefined];
  return `"edits": [${shown.map((e) => editShape(e)).join(", ")}${edits.length > 2 ? ", ..." : ""}]`;
}

function hasEditFields(value: Record<string, unknown>): boolean {
  return (Object.keys(KEY_ALIASES) as EditKey[]).some(
    (key) => key in value || KEY_ALIASES[key].some((alias) => alias in value),
  );
}

/** One edit with its keys spelled as the tool spells them. */
function canonicalEdit(
  raw: unknown,
  index: number,
  repairs: string[],
): Record<string, unknown> {
  let value = raw;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (isRecord(parsed)) {
        repairs.push(
          `edit ${index} arrived as a JSON string; read as an object`,
        );
        value = parsed;
      }
    } catch {
      // stays a string: refused below
    }
  }
  if (!isRecord(value)) {
    throw new ContinueError(
      ContinueErrorReason.FindAndReplaceMissingOldString,
      `Edit at index ${index} is ${value === null ? "null" : typeof value}, not an object. Each entry of edits is an object: ${editShape(undefined)}.`,
    );
  }
  const edit: Record<string, unknown> = { ...value };
  for (const key of Object.keys(KEY_ALIASES) as EditKey[]) {
    const alias = KEY_ALIASES[key].find((a) => a in edit);
    if (alias === undefined) continue;
    if (key in edit) {
      if (edit[alias] !== edit[key]) {
        throw new ContinueError(
          ContinueErrorReason.FindAndReplaceMissingOldString,
          `Edit at index ${index} has both "${key}" and "${alias}" with different values, so which one is meant is unclear. Send only "${key}": ${editShape(edit)}.`,
        );
      }
    } else {
      edit[key] = edit[alias];
      repairs.push(`edit ${index}: "${alias}" read as "${key}"`);
    }
    delete edit[alias];
  }
  if (typeof edit.replace_all === "string") {
    const text = edit.replace_all.trim().toLowerCase();
    if (text === "true" || text === "false") {
      edit.replace_all = text === "true";
      repairs.push(`edit ${index}: replace_all "${text}" read as a boolean`);
    }
  }
  return edit;
}

/** The edits a call holds, in whichever of the near shapes it sent them. */
function editsOf(args: Record<string, unknown>, repairs: string[]): unknown[] {
  const topLevel = hasEditFields(args);
  if (!("edits" in args) || args.edits === undefined || args.edits === null) {
    if (topLevel) {
      repairs.push(
        "old_string and new_string were at the top level; read as one edit",
      );
      const { filepath: _f, file_path: _fp, edits: _e, ...edit } = args;
      return [edit];
    }
    throw new ContinueError(
      ContinueErrorReason.MultiEditEditsArrayRequired,
      `The multi_edit call has no "edits", so nothing was changed. edits is a JSON array of objects (not a string), each with "old_string" and "new_string": ${callShape([])}.`,
    );
  }
  if (topLevel) {
    throw new ContinueError(
      ContinueErrorReason.MultiEditEditsArrayRequired,
      `The multi_edit call has both "edits" and an old_string or new_string at the top level, so which edits are meant is unclear. Put every change in edits: ${callShape([])}.`,
    );
  }
  let edits: unknown = args.edits;
  if (typeof edits === "string") {
    try {
      edits = JSON.parse(edits);
      repairs.push("edits arrived as a JSON string; read as JSON");
    } catch (e) {
      const why = e instanceof Error ? ` (${e.message})` : "";
      throw new ContinueError(
        ContinueErrorReason.MultiEditEditsArrayRequired,
        `edits arrived as a string that is not valid JSON${why}, so nothing was changed. Send edits as a JSON array of objects, not as a string: ${callShape([])}. In old_string and new_string, write a newline as \\n and a double quote as \\", the usual JSON escapes.`,
      );
    }
  }
  if (Array.isArray(edits)) return edits;
  if (isRecord(edits)) {
    if (hasEditFields(edits)) {
      repairs.push("edits was one object, not an array; read as one edit");
      return [edits];
    }
    // {"0": {...}, "1": {...}}: an array written as an object
    const keys = Object.keys(edits);
    if (keys.length > 0 && keys.every((k, i) => k === String(i))) {
      repairs.push("edits was an object keyed 0, 1, ...; read as an array");
      return keys.map((k) => (edits as Record<string, unknown>)[k]);
    }
  }
  throw new ContinueError(
    ContinueErrorReason.MultiEditEditsArrayRequired,
    `edits is ${edits === null ? "null" : typeof edits}, not an array, so nothing was changed. Send edits as a JSON array of objects: ${callShape([])}.`,
  );
}

/**
 * Validates multi-edit arguments and all edits in a single pass, reading the
 * near shapes described at the top of this file.
 * @returns The edits in the tool's shape, and what was read differently
 * @throws ContinueError naming the edit's index and the shape to send
 */
export function validateMultiEdit(args: unknown): {
  edits: EditOperation[];
  repairs: string[];
} {
  if (!isRecord(args)) {
    throw new ContinueError(
      ContinueErrorReason.MultiEditEditsArrayRequired,
      `The multi_edit arguments are not an object, so nothing was changed. Send {"filepath": "<path>", ${callShape([])}}.`,
    );
  }
  const repairs: string[] = [];
  const raw = editsOf(args, repairs);

  if (raw.length === 0) {
    throw new ContinueError(
      ContinueErrorReason.MultiEditEditsArrayEmpty,
      `edits is an empty array, so there is nothing to change. Put at least one edit in it: ${callShape([])}.`,
    );
  }

  const edits: EditOperation[] = [];
  let firstNoOp: number | undefined;
  for (let i = 0; i < raw.length; i++) {
    const edit = canonicalEdit(raw[i], i, repairs);
    // An entry that replaces a text with itself changes nothing. Beside real
    // edits it is skipped (and said so), not a reason to refuse them all; a
    // call of only such entries is still refused below, by the usual check.
    if (
      raw.length > 1 &&
      typeof edit.old_string === "string" &&
      edit.old_string !== "" &&
      edit.old_string === edit.new_string
    ) {
      firstNoOp ??= i;
      repairs.push(
        `edit ${i} replaced a text with itself and was skipped; the edits after it are numbered one lower in any message`,
      );
      continue;
    }
    try {
      validateSingleEdit(edit.old_string, edit.new_string, edit.replace_all, i);
    } catch (e) {
      // The check's own reason, with the shape this edit should have
      if (
        e instanceof ContinueError &&
        (e.reason === ContinueErrorReason.FindAndReplaceMissingOldString ||
          e.reason === ContinueErrorReason.FindAndReplaceMissingNewString)
      ) {
        const keys = Object.keys(edit);
        throw new ContinueError(
          e.reason,
          `${e.message}. Edit ${i} has ${keys.length ? `the keys ${keys.map((k) => `"${k}"`).join(", ")}` : "no keys"}; each edit is ${editShape(edit)}.`,
        );
      }
      throw e;
    }

    // Only the first edit can have empty old_string (for insertion at beginning)
    if (i > 0 && edit.old_string === "") {
      throw new ContinueError(
        ContinueErrorReason.FindAndReplaceNonFirstEmptyOldString,
        `Edit at index ${i}: old_string cannot be empty. Only the first edit can have an empty old_string for insertion at the beginning of the file.`,
      );
    }
    edits.push({
      old_string: edit.old_string as string,
      new_string: edit.new_string as string,
      ...(edit.replace_all !== undefined
        ? { replace_all: edit.replace_all as boolean }
        : {}),
    });
  }

  if (edits.length === 0 && firstNoOp !== undefined) {
    // Every entry was a no-op: refused as a single no-op always was
    const edit = canonicalEdit(raw[firstNoOp], firstNoOp, []);
    validateSingleEdit(
      edit.old_string,
      edit.new_string,
      edit.replace_all,
      firstNoOp,
    );
  }

  return { edits, repairs };
}
