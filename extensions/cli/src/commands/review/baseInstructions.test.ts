import { describe, expect, it } from "vitest";

import {
  parseMinSeverity,
  readInstructionFromBase,
  severityInstruction,
} from "./baseInstructions.js";

const WIN = process.platform === "win32";
const TOP = WIN ? "C:\\repo" : "/repo";
const OUTSIDE = WIN ? "C:\\other\\x.md" : "/other/x.md";

function fakeGit(files: Record<string, string>, refs = ["main"]) {
  return (args: string[]): string | null => {
    if (args[0] === "rev-parse" && args[1] === "--show-toplevel") return TOP;
    if (args[0] === "rev-parse") {
      return refs.includes(args[3].replace("^{commit}", "")) ? "abc" : null;
    }
    if (args[0] === "show") {
      const [ref, file] = args[1].split(":");
      return refs.includes(ref) && file in files ? files[file] : null;
    }
    return null;
  };
}

describe("readInstructionFromBase", () => {
  it("returns the base ref's text for a repository file", () => {
    const git = fakeGit({ ".continuous/agents/sec.md": "base rules" });
    const r = readInstructionFromBase(
      ".continuous/agents/sec.md",
      "main",
      TOP,
      git,
    );
    expect(r).toEqual({ kind: "base", text: "base rules" });
  });

  it("treats a file the pull request adds as missing at base", () => {
    const r = readInstructionFromBase("new.md", "main", TOP, fakeGit({}));
    expect(r).toEqual({ kind: "missing-at-base" });
  });

  it("leaves a path outside the repository to the disk", () => {
    const r = readInstructionFromBase(OUTSIDE, "main", TOP, fakeGit({}));
    expect(r).toEqual({ kind: "disk" });
  });

  it("leaves everything to the disk when the base ref does not resolve", () => {
    const git = fakeGit({ "a.md": "x" });
    expect(readInstructionFromBase("a.md", "nope", TOP, git)).toEqual({
      kind: "disk",
    });
  });
});

describe("severity", () => {
  it("adds nothing without the option, and a rule with it", () => {
    expect(severityInstruction(undefined)).toBe("");
    expect(severityInstruction("high")).toContain("ONLY high-severity");
  });

  it("rejects an unknown level", () => {
    expect(parseMinSeverity(undefined)).toBeUndefined();
    expect(parseMinSeverity("high")).toBe("high");
    expect(() => parseMinSeverity("low")).toThrow(/high/);
  });
});
