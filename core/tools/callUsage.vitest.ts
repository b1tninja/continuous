import { describe, expect, it } from "vitest";

import { editArgumentsMissing, editFailureResult } from "../edit/editFailure";
import { ContinueErrorReason } from "../util/errors";
import { toolCallUsage } from "./callUsage";
import { createNewFileTool } from "./definitions/createNewFile";
import { multiEditTool } from "./definitions/multiEdit";
import { singleFindAndReplaceTool } from "./definitions/singleFindAndReplace";

describe("the shape of a correct call, after a failed one", () => {
  it("names each parameter, its type and which are optional", () => {
    const usage = toolCallUsage(singleFindAndReplaceTool)!;
    expect(usage).toContain(
      'single_find_and_replace takes {"filepath": string, "old_string": string, "new_string": string, "replace_all"?: boolean}.',
    );
  });

  it("gives one example with real JSON values", () => {
    const usage = toolCallUsage(singleFindAndReplaceTool)!;
    const example = usage.split("For example: ")[1];
    expect(example).toMatch(/^single_find_and_replace\(\{.*\}\)$/);
    const args = JSON.parse(example.slice(example.indexOf("(") + 1, -1));
    expect(args.old_string).toBe("const port = 3000;");
    expect(args.filepath).toBe("src/app.ts");
  });

  it("describes nested arrays of objects", () => {
    const usage = toolCallUsage(multiEditTool)!;
    expect(usage).toContain('"edits": array of {"old_string": string');
    expect(usage).toMatch(/"edits":\[\{"old_string"/);
  });

  it("names create_new_file's overwrite", () => {
    expect(toolCallUsage(createNewFileTool)).toContain('"overwrite"?: boolean');
  });

  it("is undefined for a tool without a schema", () => {
    expect(toolCallUsage(undefined)).toBeUndefined();
    expect(toolCallUsage({ function: { name: "x" } })).toBeUndefined();
  });

  it("an invalid-arguments edit failure ends with the usage", () => {
    const text = editFailureResult({
      tool: "single_find_and_replace",
      file: "a.ts",
      cause: "invalid-arguments",
      detail: "string old_string is required",
      usage: toolCallUsage(singleFindAndReplaceTool),
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe(
      "single_find_and_replace did not change a.ts: the arguments are not a valid edit.",
    );
    expect(lines.at(-1)).toMatch(/^For example: single_find_and_replace\(/);
  });

  it("only missing arguments count as a fragment whose arguments are dropped", () => {
    expect(
      editArgumentsMissing(ContinueErrorReason.FindAndReplaceMissingOldString),
    ).toBe(true);
    expect(
      editArgumentsMissing(
        ContinueErrorReason.FindAndReplaceIdenticalOldAndNewStrings,
      ),
    ).toBe(false);
    expect(
      editArgumentsMissing(ContinueErrorReason.FindAndReplaceOldStringNotFound),
    ).toBe(false);
  });
});
