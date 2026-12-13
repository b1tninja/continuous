import { describe, expect, it } from "vitest";
import { multiEditTool } from "../../tools/definitions/multiEdit";
import { ContinueError, ContinueErrorReason } from "../../util/errors";
import { validateMultiEdit } from "./multiEditValidation";

const EDIT = { old_string: "a = 1", new_string: "a = 2" };

function refusal(args: unknown): ContinueError {
  try {
    validateMultiEdit(args);
  } catch (e) {
    if (e instanceof ContinueError) return e;
    throw e;
  }
  throw new Error("expected a refusal");
}

describe("multi_edit reads the near shapes a model sends", () => {
  it("edits as a JSON string", () => {
    const { edits, repairs } = validateMultiEdit({
      filepath: "a.ts",
      edits: JSON.stringify([EDIT]),
    });
    expect(edits).toEqual([EDIT]);
    expect(repairs).toEqual(["edits arrived as a JSON string; read as JSON"]);
  });

  it("edits as one object, or one object in a JSON string", () => {
    expect(validateMultiEdit({ edits: EDIT }).edits).toEqual([EDIT]);
    expect(validateMultiEdit({ edits: JSON.stringify(EDIT) }).edits).toEqual([
      EDIT,
    ]);
  });

  it("edits as an object keyed 0, 1, ...", () => {
    const second = { old_string: "b", new_string: "c" };
    expect(
      validateMultiEdit({ edits: { "0": EDIT, "1": second } }).edits,
    ).toEqual([EDIT, second]);
  });

  it("an entry that is a JSON string", () => {
    expect(validateMultiEdit({ edits: [JSON.stringify(EDIT)] }).edits).toEqual([
      EDIT,
    ]);
  });

  it("the single-edit fields at the top level, replace_all included", () => {
    const { edits, repairs } = validateMultiEdit({
      filepath: "a.ts",
      old_string: "x",
      new_string: "y",
      replace_all: true,
    });
    expect(edits).toEqual([
      { old_string: "x", new_string: "y", replace_all: true },
    ]);
    expect(repairs[0]).toMatch(/top level/);
  });

  it.each([
    ["oldString", "newString"],
    ["old_str", "new_str"],
    ["old", "new"],
    ["oldText", "newText"],
  ])("keys spelled %s / %s", (oldKey, newKey) => {
    const { edits, repairs } = validateMultiEdit({
      edits: [{ [oldKey]: "a = 1", [newKey]: "a = 2", replaceAll: true }],
    });
    expect(edits).toEqual([{ ...EDIT, replace_all: true }]);
    expect(repairs).toContain(`edit 0: "${oldKey}" read as "old_string"`);
  });

  it('replace_all written as "true"', () => {
    expect(
      validateMultiEdit({ edits: [{ ...EDIT, replace_all: "true" }] }).edits,
    ).toEqual([{ ...EDIT, replace_all: true }]);
  });

  it("the call itself carries the edits on in the tool's own shape", async () => {
    const ide = {
      readFile: async () => "a = 1\n",
      fileExists: async () => true,
      getWorkspaceDirs: async () => ["file:///w"],
    };
    const out = await multiEditTool.preprocessArgs!(
      { filepath: "a.ts", edits: JSON.stringify([EDIT]) },
      { ide } as any,
    );
    expect(out.edits).toEqual([EDIT]);
    expect(out.newFileContents).toBe("a = 2\n");
  });
});

describe("what has no one meaning is refused with the index and the shape", () => {
  it("no edits at all", () => {
    const e = refusal({ filepath: "a.ts" });
    expect(e.reason).toBe(ContinueErrorReason.MultiEditEditsArrayRequired);
    expect(e.message).toContain(
      'edits is a JSON array of objects (not a string), each with "old_string" and "new_string"',
    );
  });

  it("a string that is not JSON says how to escape", () => {
    const e = refusal({ edits: "[{old_string: a}]" });
    expect(e.reason).toBe(ContinueErrorReason.MultiEditEditsArrayRequired);
    expect(e.message).toMatch(/not valid JSON/);
    expect(e.message).toContain(
      'write a newline as \\n and a double quote as \\"',
    );
  });

  it("both edits and a top-level old_string", () => {
    expect(refusal({ edits: [EDIT], old_string: "z" }).message).toMatch(
      /both "edits" and an old_string/,
    );
  });

  it("an entry with no old_string names its index, its keys, and the shape with its values", () => {
    const e = refusal({
      edits: [EDIT, { find: "q", new_string: "r" }],
    });
    expect(e.reason).toBe(ContinueErrorReason.FindAndReplaceMissingOldString);
    expect(e.message).toBe(
      'edit at index 1: string old_string is required. Edit 1 has the keys "find", "new_string"; each edit is {"old_string": "<exact text to replace>", "new_string": "r"}.',
    );
  });

  it("an alias that disagrees with the key", () => {
    expect(
      refusal({ edits: [{ old_string: "a", oldString: "b", new_string: "c" }] })
        .message,
    ).toMatch(/Edit at index 0 has both "old_string" and "oldString"/);
  });

  it("an entry that is not an object", () => {
    expect(refusal({ edits: [EDIT, 7] }).message).toMatch(
      /^Edit at index 1 is number, not an object/,
    );
  });

  it("an empty array", () => {
    expect(refusal({ edits: [] }).reason).toBe(
      ContinueErrorReason.MultiEditEditsArrayEmpty,
    );
  });
});
