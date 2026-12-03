import { beforeEach, describe, expect, it, vi } from "vitest";

const getWorkspaceFolder = vi.fn();
const state: { editor: any } = { editor: undefined };

vi.mock("vscode", () => ({
  workspace: { getWorkspaceFolder: (u: unknown) => getWorkspaceFolder(u) },
  window: {
    get activeTextEditor() {
      return state.editor;
    },
  },
}));

import {
  clearDocumentContentCache,
  handleTextDocumentChange,
  initDocumentContentCache,
} from "./editLoggingUtils";

const pos = (line: number, character: number) => ({ line, character });

function makeEvent(text: string, nChanges: number) {
  const getText = vi.fn(() => text);
  const uri = { toString: () => "file:///a.ts" };
  const contentChanges = Array.from({ length: nChanges }, (_, i) => ({
    range: { start: pos(i, 0), end: pos(i, 1) },
    text: "x",
  }));
  return {
    event: { document: { uri, getText }, contentChanges } as any,
    getText,
  };
}

function run(event: any, configHandler: any) {
  return handleTextDocumentChange(
    event,
    configHandler,
    {} as any,
    undefined as any,
    (async () => []) as any,
  );
}

describe("handleTextDocumentChange hot path", () => {
  const loadConfig = vi.fn();
  const configHandler = { loadConfig } as any;

  beforeEach(() => {
    loadConfig.mockReset();
    getWorkspaceFolder.mockReturnValue({
      uri: { toString: () => "file:///w" },
    });
    state.editor = { selection: { active: pos(0, 1) } };
    clearDocumentContentCache("file:///a.ts");
  });

  it("does not load the configuration and reads the text once for many changes", async () => {
    const { event, getText } = makeEvent("hello", 50);
    const out = await run(event, configHandler);
    expect(loadConfig).not.toHaveBeenCalled();
    expect(getText).toHaveBeenCalledTimes(1);
    expect(out?.actions).toHaveLength(50);
  });

  it("small events keep their shape and the pre-edit cache", async () => {
    initDocumentContentCache({
      uri: { toString: () => "file:///a.ts" },
      getText: () => "before",
    } as any);
    const out = await run(makeEvent("after", 1).event, configHandler);
    expect(out?.actions[0]).toMatchObject({
      filepath: "file:///a.ts",
      fileContents: "after",
      fileContentsBefore: "before",
      editText: "x",
      workspaceDir: "file:///w",
    });
    const out2 = await run(makeEvent("after2", 1).event, configHandler);
    expect(out2?.actions[0].fileContentsBefore).toBe("after");
  });
});
