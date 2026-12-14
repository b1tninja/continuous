import { describe, expect, it } from "vitest";
import { isStaleEditorError } from "./staleEditor";

describe("isStaleEditorError", () => {
  it("recognises VS Code's message for an editor that is gone", () => {
    expect(
      isStaleEditorError(
        new Error(
          "Illegal argument: TextEditor(vs.editor.ICodeEditor:1,$model35)",
        ),
      ),
    ).toBe(true);
    expect(
      isStaleEditorError(
        "illegal argument: TextEditor(vs.editor.ICodeEditor:2,$model9)",
      ),
    ).toBe(true);
  });
  it("does not take other errors for it", () => {
    expect(isStaleEditorError(new Error("Illegal argument: range"))).toBe(
      false,
    );
    expect(isStaleEditorError(new Error("connection reset"))).toBe(false);
    expect(isStaleEditorError(undefined)).toBe(false);
    expect(isStaleEditorError(null)).toBe(false);
    expect(isStaleEditorError({})).toBe(false);
  });
});
