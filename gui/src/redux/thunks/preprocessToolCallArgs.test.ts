import { ToolCallState } from "core";
import { multiEditTool } from "core/tools/definitions/multiEdit";
import { describe, expect, it } from "vitest";
import { AppThunkDispatch } from "../store";
import { IIdeMessenger } from "../../context/IdeMessenger";
import {
  preprocessToolCalls,
  refuseTruncatedToolCalls,
} from "./preprocessToolCallArgs";

function call(id: string, args: string): ToolCallState {
  return {
    toolCallId: id,
    toolCall: {
      id,
      type: "function",
      function: { name: "multi_edit", arguments: args },
    },
    status: "generated",
    parsedArgs: {},
    tool: multiEditTool,
  };
}

/** The actions refuseTruncatedToolCalls dispatched, by type. */
function run(calls: ToolCallState[], stopReason?: string) {
  const actions: { type: string; payload: any }[] = [];
  const dispatch = ((action: { type: string; payload: any }) => {
    actions.push(action);
    return action;
  }) as unknown as AppThunkDispatch;
  refuseTruncatedToolCalls(dispatch, calls, 128000, stopReason);
  const outputs = actions
    .filter((a) => a.type.endsWith("updateToolCallOutput"))
    .map((a) => a.payload.contextItems[0]);
  const errored = actions
    .filter((a) => a.type.endsWith("errorToolCall"))
    .map((a) => a.payload.toolCallId);
  return { outputs, errored };
}

const PARTIAL = '{"edits": [{"old_string": "a", "new_string": "b';
const COMPLETE = '{"edits": [{"old_string": "a", "new_string": "b"}]}';

describe("refuseTruncatedToolCalls", () => {
  it("says cut off when the reply hit its output limit", () => {
    const { outputs, errored } = run([call("a", PARTIAL)], "max_tokens");
    expect(errored).toEqual(["a"]);
    expect(outputs[0].name).toBe("Cut off");
    expect(outputs[0].content).toContain("output limit of 128000 tokens");
  });

  it("says cut off for OpenAI's length stop reason too", () => {
    expect(run([call("a", PARTIAL)], "length").outputs[0].name).toBe("Cut off");
  });

  // The false verdict: a 1,100-character edit whose fragments landed on
  // another call was refused as cut off at 128000 tokens
  it("says the arguments arrived incomplete when the reply ended normally", () => {
    for (const reason of ["tool_use", "tool_calls", "end_turn", "stop"]) {
      const { outputs } = run([call("a", PARTIAL)], reason);
      expect(outputs[0].name).toBe("Incomplete arguments");
      expect(outputs[0].content).toContain("not the output limit");
      expect(outputs[0].content).not.toContain("smaller pieces");
    }
  });

  it("keeps the cut-off message when no stop reason was reported", () => {
    expect(run([call("a", PARTIAL)]).outputs[0].name).toBe("Cut off");
  });

  it("leaves a call with complete arguments alone", () => {
    const { outputs, errored } = run([call("a", COMPLETE)], "tool_use");
    expect(outputs).toEqual([]);
    expect(errored).toEqual([]);
  });

  it("refuses only the incomplete call of a parallel set", () => {
    const { errored } = run(
      [call("a", COMPLETE), call("b", PARTIAL)],
      "tool_use",
    );
    expect(errored).toEqual(["b"]);
  });
});

describe("preprocessToolCalls", () => {
  async function run(
    content: Record<string, unknown>,
    raw = "{}",
    parsedArgs: Record<string, unknown> = {},
  ) {
    const actions: { type: string; payload: any }[] = [];
    const dispatch = ((action: { type: string; payload: any }) => {
      actions.push(action);
      return action;
    }) as unknown as AppThunkDispatch;
    const ideMessenger = {
      request: async () => ({ status: "success", content }),
    } as unknown as IIdeMessenger;
    await preprocessToolCalls(dispatch, ideMessenger, [
      { ...call("a", raw), parsedArgs },
    ]);
    return actions;
  }
  const cleared = (actions: { type: string; payload: any }[]) =>
    actions.some((a) => a.type.endsWith("clearToolCallArguments"));

  // A string sent for an array: core reads it, and the call keeps the result
  it("takes the arguments core repaired, with what was changed", async () => {
    const edits = [{ old_string: "a", new_string: "b" }];
    const repairs = [
      {
        kind: "string-to-literal",
        argument: "edits",
        from: JSON.stringify(edits),
        to: edits,
      },
    ];
    const actions = await run({
      preprocessedArgs: { edits },
      args: { edits },
      argRepairs: repairs,
    });
    expect(
      actions.find((a) => a.type.endsWith("setRepairedToolCallArgs"))?.payload,
    ).toEqual({ toolCallId: "a", args: { edits }, repairs });
  });

  it("leaves the arguments alone when nothing was repaired", async () => {
    const actions = await run({ preprocessedArgs: {} });
    expect(
      actions.some((a) => a.type.endsWith("setRepairedToolCallArgs")),
    ).toBe(false);
  });

  it("a fragment's arguments are dropped and the result shows a correct call", async () => {
    // What arrived when argument pieces landed on the wrong call
    const actions = await run(
      {
        errorReason: "find_and_replace_missing_old_string",
        errorMessage: "string old_string is required",
      },
      '{"filepath": "src/a.ts{',
      { filepath: "src/a.ts{" },
    );
    expect(
      actions.find((a) => a.type.endsWith("clearToolCallArguments"))?.payload,
    ).toEqual({ toolCallId: "a" });
    const content = actions.find((a) => a.type.endsWith("updateToolCallOutput"))
      ?.payload.contextItems[0].content;
    expect(content).toContain("the arguments are not a valid edit");
    expect(content).toContain('multi_edit takes {"filepath": string');
    expect(content).toContain("For example: multi_edit(");
  });

  it("an edit that is valid but wrong keeps its arguments", async () => {
    const actions = await run({
      errorReason: "find_and_replace_old_string_not_found",
      errorMessage: "string not found in file",
    });
    expect(cleared(actions)).toBe(false);
  });

  it("a whole edit with one bad entry keeps the edits the model meant", async () => {
    const args = {
      filepath: "src/a.ts",
      edits: [{ old_string: "a", new_string: "b" }, { old_string: "c" }],
    };
    const actions = await run(
      {
        errorReason: "find_and_replace_missing_new_string",
        errorMessage: "Edit at index 1: new_string is required",
      },
      JSON.stringify(args),
      args,
    );
    expect(cleared(actions)).toBe(false);
  });

  it("edits sent as a string are kept", async () => {
    const args = {
      filepath: "src/a.ts",
      edits: '[{"old_string":"a","new_string":"b"}]',
    };
    const actions = await run(
      {
        errorReason: "multi_edit_edits_array_required",
        errorMessage: "edits array is required",
      },
      JSON.stringify(args),
      args,
    );
    expect(cleared(actions)).toBe(false);
  });
});
