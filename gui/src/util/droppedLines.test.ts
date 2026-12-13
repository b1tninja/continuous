import { describe, expect, it } from "vitest";
import { droppedLines, droppedLinesNote, newStringsOf } from "./droppedLines";

describe("newStringsOf", () => {
  it("reads one edit, an edits list, and both", () => {
    expect(newStringsOf({ new_string: "a" })).toEqual(["a"]);
    expect(
      newStringsOf({ edits: [{ new_string: "a" }, { new_string: "b" }] }),
    ).toEqual(["a", "b"]);
    expect(
      newStringsOf({ new_string: "a", edits: [{ new_string: "b" }] }),
    ).toEqual(["a", "b"]);
  });
  it("ignores anything else", () => {
    expect(newStringsOf(undefined)).toEqual([]);
    expect(newStringsOf("x")).toEqual([]);
    expect(newStringsOf({ edits: [null, 3, { new_string: 4 }] })).toEqual([]);
    expect(newStringsOf({ edits: "no" })).toEqual([]);
  });
});

describe("droppedLines", () => {
  const saved = 'import { a } from "a";\n\nexport const x = a;\n';
  it("is empty when every added line is still there", () => {
    expect(droppedLines(["export const x = a;"], saved)).toEqual([]);
    expect(droppedLines([], saved)).toEqual([]);
    expect(droppedLines([""], saved)).toEqual([]);
  });
  it("names an added line that is gone, once", () => {
    expect(
      droppedLines(['import { b } from "b";', 'import { b } from "b";'], saved),
    ).toEqual(['import { b } from "b";']);
  });
  it("does not count a re-indent or CRLF as a loss", () => {
    expect(droppedLines(["    export const x = a;\r\n"], saved)).toEqual([]);
    expect(droppedLines(["a", "b"], "  a\r\n\tb")).toEqual([]);
  });
  it("counts a rewritten line as lost", () => {
    expect(droppedLines(["const s = 'q';"], 'const s = "q";')).toEqual([
      "const s = 'q';",
    ]);
  });
  it("keeps the order across edits", () => {
    expect(droppedLines(["x1\ny1", "z1"], "y1")).toEqual(["x1", "z1"]);
  });
});

describe("droppedLinesNote", () => {
  it("is undefined when nothing was lost", () => {
    expect(droppedLinesNote(["a"], "a")).toBeUndefined();
  });
  it("quotes one line and says why", () => {
    const note = droppedLinesNote(['import { b } from "b";'], "x")!;
    expect(note).toContain("this line you added no longer appears");
    expect(note).toContain('  import { b } from "b";');
    expect(note).toContain("organize imports");
  });
  it("quotes at most five of many", () => {
    const lines = Array.from({ length: 8 }, (_, i) => `line${i}`);
    const note = droppedLinesNote([lines.join("\n")], "")!;
    expect(note).toContain("these 8 lines");
    expect(note).toContain("line4");
    expect(note).not.toContain("line5");
    expect(note).toContain("... and 3 more");
  });
});
