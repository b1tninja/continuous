import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ContinueError } from "../util/errors";
import { repeatAdvice, sourceLiterals } from "../util/repeatAdvice";
import {
  incompleteToolCallResult,
  interruptedToolCallResult,
  truncatedToolCallResult,
} from "../util/truncatedJson";
import { unfinishedToolCallOutput } from "../tools/unfinishedCall";
import {
  EditFailureCause,
  editFailureResult,
  EditNotAppliedReason,
  repeatedEditResult,
} from "./editFailure";
import { validateMultiEdit } from "./searchAndReplace/multiEditValidation";
import { executeFindAndReplace } from "./searchAndReplace/performReplace";

/**
 * The owner's rule, held by a test: no text a model reads after a failure
 * tells it to do the same thing again (core/util/repeatAdvice.ts). Two
 * layers: every string literal of the modules on the failure paths, and the
 * texts the builders actually produce for every cause, tool and count.
 */

const ROOT = path.resolve(__dirname, "..", "..");

/** The modules whose strings a model reads after a failed or refused call. */
const FAILURE_PATH_SOURCES = [
  "core/edit/editFailure.ts",
  "core/edit/editRepeat.ts",
  "core/edit/searchAndReplace/multiEditValidation.ts",
  "core/edit/searchAndReplace/findAndReplaceUtils.ts",
  "core/edit/searchAndReplace/performReplace.ts",
  "core/edit/searchAndReplace/recoverMatch.ts",
  "core/edit/searchAndReplace/validateArgs.ts",
  "core/util/truncatedJson.ts",
  "core/util/containerStatus.ts",
  "core/util/web/outcomes.ts",
  "core/tools/unfinishedCall.ts",
  "core/tools/refusalText.ts",
  "core/tools/callUsage.ts",
  "core/tools/implementations/readFile.ts",
  "core/tools/implementations/readFileRange.ts",
  "core/tools/implementations/createNewFile.ts",
  "core/tools/permissions/repeatGuard.ts",
  "core/tools/permissions/shellHints.ts",
  "core/tools/permissions/commandLint.ts",
  "core/tools/definitions/editToolText.ts",
  "core/tools/definitions/multiEdit.ts",
  "core/tools/definitions/singleFindAndReplace.ts",
  "core/tools/definitions/editFile.ts",
  "core/tools/definitions/createNewFile.ts",
  "gui/src/redux/thunks/preprocessToolCallArgs.ts",
  "gui/src/redux/thunks/evaluateToolPolicies.ts",
  "gui/src/redux/thunks/callToolById.ts",
  "gui/src/redux/thunks/handleApplyStateUpdate.ts",
  "extensions/cli/src/stream/repeatGuard.ts",
  "extensions/cli/src/stream/unparsedArguments.ts",
  "extensions/cli/src/stream/midReplyDrop.ts",
  "extensions/cli/src/tools/edit.ts",
  "extensions/cli/src/tools/multiEdit.ts",
  "extensions/cli/src/tools/writeFile.ts",
];

const IDE_EDIT_TOOLS = [
  "single_find_and_replace",
  "multi_edit",
  "edit_existing_file",
];

const CAUSES: EditFailureCause[] = [
  "not-found",
  "not-unique",
  "file-changed",
  "file-missing",
  "rejected",
  "invalid-arguments",
  "apply-failed",
  "other",
];

function thrown(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ContinueError || e instanceof Error) return e.message;
  }
  throw new Error("expected a throw");
}

describe("the detector", () => {
  it("catches each piece of repeat advice the failure texts used to give", () => {
    for (const old of [
      "Read src/a.ts again and retry with the exact current text. Do not rewrite the whole file.",
      "Correct the arguments and send the call again.",
      "Nothing was written. Send the edit again once.",
      "Read src/a.ts to see what it holds now, then send the edit again once.",
      "Check the path and retry with a file that exists.",
      "This was not the output limit: the reply ended normally. Send the same call again.",
      "Send it again in smaller pieces, each in its own call.",
      "You might want to check the path and try again.",
      "Fix it and call again.",
      "Try once more after other work, and not again after that.",
      "One retry may help if the site was slow.",
    ]) {
      expect(repeatAdvice(old), old).not.toEqual([]);
    }
  });

  it("passes what forbids a repeat or says it is futile", () => {
    for (const ok of [
      "Do not send the same edit again.",
      "Do not retry this call or reach the same result another way.",
      "Retrying will not help.",
      "Sending the same command again is refused the same way.",
      "this call is identical to the one just before it, which failed",
    ]) {
      expect(repeatAdvice(ok), ok).toEqual([]);
    }
  });
});

describe("no failure-path text advises a repeat", () => {
  it.each(FAILURE_PATH_SOURCES)("%s", (file) => {
    const source = readFileSync(path.join(ROOT, file), "utf8");
    const flagged = sourceLiterals(source).flatMap(repeatAdvice);
    expect(flagged).toEqual([]);
  });

  it("every edit failure result, for every cause and tool", () => {
    const texts: string[] = [];
    for (const tool of IDE_EDIT_TOOLS) {
      for (const cause of CAUSES) {
        texts.push(
          editFailureResult({ tool, file: "src/a.ts", cause, detail: "x" }),
          editFailureResult({ tool, cause, usage: `${tool} takes {}` }),
        );
        for (const count of [2, 3, 4]) {
          texts.push(
            repeatedEditResult({
              tool,
              file: "src/a.ts",
              cause,
              count,
              firstFailure: `${tool} did not change src/a.ts: it failed.`,
            }),
          );
        }
      }
      for (const notApplied of Object.values(EditNotAppliedReason)) {
        texts.push(
          editFailureResult({
            tool,
            file: "src/a.ts",
            cause: "apply-failed",
            notApplied,
          }),
        );
      }
    }
    expect(texts.flatMap(repeatAdvice)).toEqual([]);
  });

  it("every broken-call result, for every tool and count", () => {
    const tools = [
      ...IDE_EDIT_TOOLS,
      "create_new_file",
      "run_terminal_command",
      "MultiEdit",
      "Edit",
      "Write",
      "Bash",
    ];
    const texts = tools.flatMap((tool) => [
      truncatedToolCallResult(tool, 8192),
      ...[1, 2, 3].map((n) => incompleteToolCallResult(tool, n)),
      ...[1, 2].map((n) => interruptedToolCallResult(tool, n)),
    ]);
    texts.push(
      ...["generating", "generated", "calling"].map(unfinishedToolCallOutput),
    );
    expect(texts.flatMap(repeatAdvice)).toEqual([]);
  });

  it("the errors of a bad multi_edit call and of an old_string not found", () => {
    const texts = [
      thrown(() => validateMultiEdit({ filepath: "a.ts" })),
      thrown(() => validateMultiEdit({ filepath: "a.ts", edits: "[{" })),
      thrown(() => validateMultiEdit({ filepath: "a.ts", edits: [] })),
      thrown(() => validateMultiEdit({ filepath: "a.ts", edits: [{}] })),
      thrown(() => validateMultiEdit({ edits: [{ old_string: "a" }] })),
      thrown(() =>
        executeFindAndReplace("const a = 1;\n", "const b = 2;", "c", false),
      ),
      thrown(() => executeFindAndReplace("x\nx\n", "x", "y", false, 1, true)),
    ];
    expect(texts.flatMap(repeatAdvice)).toEqual([]);
  });
});
