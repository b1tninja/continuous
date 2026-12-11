import { createNewFileTool } from "core/tools/definitions/createNewFile";
import Mustache from "mustache";
import { describe, expect, it } from "vitest";

import { templateArgs } from "./templateArgs";

const say = (args: Record<string, unknown>) =>
  Mustache.render(createNewFileTool.wouldLikeTo!, templateArgs(args));

describe("a tool's wording reads a flag sent as a string as the flag", () => {
  it('overwrite "false" is a create, not a replace', () => {
    expect(say({ filepath: "a.ts", overwrite: "false" })).toBe("create a.ts");
  });

  it('overwrite true and "true" are a replace', () => {
    expect(say({ filepath: "a.ts", overwrite: true })).toBe(
      "replace all of a.ts",
    );
    expect(say({ filepath: "a.ts", overwrite: "TRUE" })).toBe(
      "replace all of a.ts",
    );
  });

  it("no overwrite is a create; other values are left as they are", () => {
    expect(say({ filepath: "a.ts" })).toBe("create a.ts");
    expect(templateArgs({ filepath: "false.ts", n: 1 })).toEqual({
      filepath: "false.ts",
      n: 1,
    });
    expect(templateArgs(undefined)).toEqual({});
  });
});
