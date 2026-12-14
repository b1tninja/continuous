import { describe, expect, it } from "vitest";
import { ContinueError, ContinueErrorReason } from "../../util/errors";
import { validateMultiEdit } from "./multiEditValidation";

const REAL = { old_string: "a = 1", new_string: "a = 2" };
const NO_OP = { old_string: "same", new_string: "same" };

describe("a multi_edit entry that replaces a text with itself", () => {
  it("is skipped beside real edits, and said so", () => {
    const { edits, repairs } = validateMultiEdit({
      filepath: "a.ts",
      edits: [REAL, NO_OP],
    });
    expect(edits).toEqual([REAL]);
    expect(repairs).toHaveLength(1);
    expect(repairs[0]).toContain("edit 1 replaced a text with itself");
  });

  it("is skipped at the start and in the middle too, keeping the order of the rest", () => {
    const other = { old_string: "b", new_string: "c" };
    const { edits, repairs } = validateMultiEdit({
      filepath: "a.ts",
      edits: [NO_OP, REAL, NO_OP, other],
    });
    expect(edits).toEqual([REAL, other]);
    expect(repairs).toHaveLength(2);
  });

  it("is still refused when it is the only edit", () => {
    expect(() =>
      validateMultiEdit({ filepath: "a.ts", edits: [NO_OP] }),
    ).toThrow("old_string and new_string must be different");
  });

  it("is still refused when every entry is one, naming the first", () => {
    let error: unknown;
    try {
      validateMultiEdit({ filepath: "a.ts", edits: [NO_OP, NO_OP] });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ContinueError);
    expect((error as ContinueError).reason).toBe(
      ContinueErrorReason.FindAndReplaceIdenticalOldAndNewStrings,
    );
    expect((error as ContinueError).message).toContain("edit at index 0");
  });

  it("does not skip an insertion (an empty old_string) or a replace_all edit that differs", () => {
    const insert = { old_string: "", new_string: "header\n" };
    const { edits, repairs } = validateMultiEdit({
      filepath: "a.ts",
      edits: [insert, { ...REAL, replace_all: true }],
    });
    expect(edits).toEqual([insert, { ...REAL, replace_all: true }]);
    expect(repairs).toEqual([]);
  });

  it("does not hide other problems in the same call", () => {
    expect(() =>
      validateMultiEdit({
        filepath: "a.ts",
        edits: [NO_OP, { new_string: "x" }],
      }),
    ).toThrow(/Edit at index 1|edit at index 1/);
  });
});
