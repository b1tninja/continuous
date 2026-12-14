import { render, screen } from "@testing-library/react";
import { ToolCallState } from "core";
import { BuiltInToolNames } from "core/tools/builtIn";
import { describe, expect, it, vi } from "vitest";
import FunctionSpecificToolCallDiv from "./FunctionSpecificToolCallDiv";

/* Each card shows the props it was given, so the types that reach it are seen. */
vi.mock("./FindAndReplace", () => ({
  FindAndReplaceDisplay: (props: any) => (
    <pre data-testid="card">
      {JSON.stringify([props.relativeFilePath, props.edits])}
    </pre>
  ),
}));
vi.mock("./CreateFile", () => ({
  CreateFile: (props: any) => (
    <pre data-testid="card">
      {JSON.stringify([props.relativeFilepath, props.fileContents])}
    </pre>
  ),
}));
vi.mock("./EditFile", () => ({
  EditFile: (props: any) => (
    <pre data-testid="card">
      {JSON.stringify([props.relativeFilePath, props.changes])}
    </pre>
  ),
}));
vi.mock("./RunTerminalCommand", () => ({
  RunTerminalCommand: (props: any) => (
    <pre data-testid="card">{JSON.stringify([props.command])}</pre>
  ),
}));

function shown(name: string, parsedArgs: unknown): unknown {
  const state = {
    toolCallId: "1",
    toolCall: { id: "1", type: "function", function: { name } },
    status: "errored",
    parsedArgs,
  } as unknown as ToolCallState;
  const view = render(
    <FunctionSpecificToolCallDiv toolCallState={state} historyIndex={0} />,
  );
  const props = JSON.parse(screen.getByTestId("card").textContent!);
  view.unmount();
  return props;
}

const PATH = ["src/a.ts"];

describe("tool call cards given arguments of the wrong type", () => {
  it("gives the edit cards strings only", () => {
    const empty = { old_string: "", new_string: "" };
    expect(
      shown(BuiltInToolNames.SingleFindAndReplace, {
        filepath: PATH,
        old_string: { a: 1 },
        new_string: 2,
      }),
    ).toEqual(["", [empty]]);
    expect(
      shown(BuiltInToolNames.MultiEdit, {
        filepath: { path: "a" },
        edits: [null, { old_string: "x", new_string: ["y"] }],
      }),
    ).toEqual(["", [empty, { old_string: "x", new_string: "" }]]);
    expect(
      shown(BuiltInToolNames.MultiEdit, { filepath: "a.ts", edits: "[]" }),
    ).toEqual(["a.ts", []]);
  });

  it("gives the file and terminal cards strings only", () => {
    expect(
      shown(BuiltInToolNames.CreateNewFile, { filepath: PATH, contents: {} }),
    ).toEqual(["", ""]);
    expect(
      shown(BuiltInToolNames.EditExistingFile, { filepath: 3, changes: [] }),
    ).toEqual(["", ""]);
    expect(
      shown(BuiltInToolNames.RunTerminalCommand, { command: ["ls", "-l"] }),
    ).toEqual([""]);
  });
});
