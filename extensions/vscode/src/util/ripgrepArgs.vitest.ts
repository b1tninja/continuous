import { describe, expect, it } from "vitest";
import {
  IGNORE_FILE_NAMES,
  NO_MATCHES,
  ignoreFileArgs,
  ripgrepOutcome,
  searchableDirs,
} from "./ripgrepArgs";

describe("ignoreFileArgs", () => {
  it("names only the ignore files that exist, in order", () => {
    const have = new Set([".gitignore", ".continueignore"]);
    expect(ignoreFileArgs(IGNORE_FILE_NAMES, (n) => have.has(n))).toEqual([
      "--ignore-file",
      ".continueignore",
      "--ignore-file",
      ".gitignore",
    ]);
  });
  it("is empty when none exist, so ripgrep has no missing file to complain of", () => {
    expect(ignoreFileArgs(IGNORE_FILE_NAMES, () => false)).toEqual([]);
  });
  it("names all three when all exist", () => {
    expect(ignoreFileArgs(IGNORE_FILE_NAMES, () => true)).toHaveLength(6);
  });
  it("is empty for no names", () => {
    expect(ignoreFileArgs([], () => true)).toEqual([]);
  });
});

describe("ripgrepOutcome", () => {
  it("returns the output of a run that found matches", () => {
    expect(ripgrepOutcome(0, "./a.ts\n1:hit", "")).toEqual({
      kind: "output",
      text: "./a.ts\n1:hit",
    });
  });
  it("says there were no matches for exit 1", () => {
    expect(ripgrepOutcome(1, "", "")).toEqual({
      kind: "output",
      text: NO_MATCHES,
    });
  });
  it("keeps the matches of a run that also hit an error (exit 2 with output)", () => {
    expect(
      ripgrepOutcome(2, "./a.ts\n1:hit", "rg: ./x: Permission denied"),
    ).toEqual({ kind: "output", text: "./a.ts\n1:hit" });
  });
  it("is an error for exit 2 with no output, and carries ripgrep's own reason", () => {
    expect(
      ripgrepOutcome(
        2,
        "  \n",
        "\nrg: .continuousignore: No such file or directory (os error 2)\n",
      ),
    ).toEqual({
      kind: "error",
      message:
        "Process exited with code 2: rg: .continuousignore: No such file or directory (os error 2)",
    });
  });
  it("keeps the old wording when ripgrep said nothing, and for other codes", () => {
    expect(ripgrepOutcome(2, "", "")).toEqual({
      kind: "error",
      message: "Process exited with code 2",
    });
    expect(ripgrepOutcome(null, "", "")).toEqual({
      kind: "error",
      message: "Process exited with code null",
    });
    expect(ripgrepOutcome(127, "", "boom")).toEqual({
      kind: "error",
      message: "Process exited with code 127: boom",
    });
  });
  it("caps a long reason", () => {
    const out = ripgrepOutcome(2, "", "x".repeat(1000));
    expect(out.kind).toBe("error");
    expect(out.kind === "error" ? out.message.length : 0).toBeLessThanOrEqual(
      400,
    );
  });
});

describe("searchableDirs", () => {
  it("keeps the folders that exist, in order", () => {
    const have = new Set(["/a", "/c"]);
    expect(searchableDirs(["/a", "/b", "/c"], (d) => have.has(d))).toEqual([
      "/a",
      "/c",
    ]);
  });

  it("returns nothing when no folder is open", () => {
    expect(searchableDirs([], () => false)).toEqual([]);
  });

  it("says so when folders are open and none exists", () => {
    expect(() => searchableDirs(["/a", "/b"], () => false)).toThrow(
      "None of the workspace folders exists",
    );
  });

  it("does not ask about a folder twice", () => {
    const asked: string[] = [];
    searchableDirs(["/a", "/b"], (d) => {
      asked.push(d);
      return true;
    });
    expect(asked).toEqual(["/a", "/b"]);
  });
});
