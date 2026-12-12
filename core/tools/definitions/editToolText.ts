/**
 * The descriptions of the file-editing tools, for the IDE (multi_edit,
 * single_find_and_replace, edit_existing_file, create_new_file) and the CLI
 * (MultiEdit, Edit, Write). Each starts with the job it is for and which
 * tool takes the other jobs, then shows one whole, correct call: a model
 * copies the shape it is shown, and a description that only names the
 * parameters ("Array of edit operations") left it to guess how nested JSON
 * is written. multi_edit's example was in the text-mode prompt only, which a
 * model with native tools never sees.
 *
 * The tool names and the path key differ between the IDE and the CLI, so
 * every text here takes them as parameters.
 */

export interface EditToolNames {
  /** The key that names the file: "filepath" (IDE) or "file_path" (CLI). */
  pathKey: string;
  read: string;
  create: string;
  /** How the whole-file tool's replace flag is written, e.g. "overwrite: true". */
  createOverwrite?: string;
}

/** The edits of the examples, as the model writes them. */
export const EXAMPLE_EDITS = `[
  {"old_string": "const port = 3000;", "new_string": "const port = Number(process.env.PORT ?? 3000);"},
  {"old_string": "getUser(", "new_string": "fetchUser(", "replace_all": true}
]`;

/** The rules every find-and-replace edit follows. */
function oldStringRules(read: string): string {
  return `- old_string is a short snippet copied exactly from the file (spaces, tabs and line breaks as they are), long enough to occur once; add a neighbouring line only when it is not unique. replace_all: true changes every occurrence instead, for a rename.
- In old_string and new_string, write a line break as \\n and escape " as \\" and \\ as \\\\, as in any JSON string.
- Read the file with ${read} first, and copy old_string from that output.`;
}

/** multi_edit / MultiEdit. */
export function multiEditDescription(
  names: EditToolNames,
  noParallel?: string,
): string {
  const whole = names.createOverwrite
    ? `${names.create} (with ${names.createOverwrite} to replace one)`
    : names.create;
  return `Change an existing file with exact find-and-replace edits, all in one call: one edit or many, anywhere in the file. For a new file, or to replace all of a file you have read, use ${whole}.

Example call. edits is a JSON array of objects, not a string:
{"${names.pathKey}": "src/app.ts", "edits": ${EXAMPLE_EDITS}}

${oldStringRules(names.read)}
- Edits apply in order, each to the text the one before it left, so a later old_string must match the file after the earlier edits. All of them are written or none is.${noParallel ? `\n- ${noParallel}` : ""}`;
}

/** The `edits` parameter of multi_edit / MultiEdit, items included. */
export const MULTI_EDIT_EDITS_SCHEMA = {
  type: "array",
  description:
    'The edits, in order: a JSON array of objects, not a string. For example [{"old_string": "a = 1", "new_string": "a = 2"}]',
  items: {
    type: "object",
    required: ["old_string", "new_string"],
    properties: {
      old_string: {
        type: "string",
        description:
          "Exact text from the file to replace, whitespace included; it must occur once unless replace_all is true",
      },
      new_string: {
        type: "string",
        description:
          "The text to put in its place; must differ from old_string",
      },
      replace_all: {
        type: "boolean",
        description:
          "Optional, default false. true replaces every occurrence of old_string",
      },
    },
  },
};

/** single_find_and_replace / Edit. */
export function singleEditDescription(
  names: EditToolNames & { other?: string },
  noParallel?: string,
): string {
  const other = names.other
    ? ` For a change spread over many places, use ${names.other}.`
    : "";
  return `Replace one exact piece of text in an existing file. Use it for most changes to an existing file; make several changes as several calls, one after another.${other} For a new file, use ${names.create}.

Example call:
{"${names.pathKey}": "src/app.ts", "old_string": "const port = 3000;", "new_string": "const port = Number(process.env.PORT ?? 3000);"}

${oldStringRules(names.read)}${noParallel ? `\n- ${noParallel}` : ""}`;
}

/** The example of edit_existing_file, whose `changes` is code with placeholders. */
export const EDIT_EXISTING_EXAMPLE_CHANGES =
  "// ... existing code ...\nfunction subtract(a: number, b: number): number {\n  return a - b;\n}\n// ... existing code ...";

/** The example of create_new_file / Write. */
export const CREATE_FILE_EXAMPLE_CONTENTS = "# To do\n\n- write the tests\n";
