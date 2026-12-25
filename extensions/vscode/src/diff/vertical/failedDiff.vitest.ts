import { DiffLine } from "core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A document that takes real edits, so what is left after a revert is real
const state = vi.hoisted(() => ({ editor: undefined as any }));

vi.mock("vscode", () => {
  class Position {
    constructor(
      public line: number,
      public character: number,
    ) {}
    translate(lines: number) {
      return new Position(this.line + lines, this.character);
    }
  }
  class Range {
    start: Position;
    end: Position;
    constructor(a: any, b: any, c?: number, d?: number) {
      this.start = c === undefined ? a : new Position(a, b);
      this.end = c === undefined ? b : new Position(c, d!);
    }
    with(start?: Position, end?: Position) {
      return new Range(start ?? this.start, end ?? this.end);
    }
  }
  class Selection extends Range {
    active: Position;
    constructor(anchor: Position, active: Position) {
      super(anchor, active);
      this.active = active;
    }
  }
  return {
    Position,
    Range,
    Selection,
    DecorationRangeBehavior: { ClosedClosed: 1 },
    TextEditorRevealType: { Default: 0 },
    commands: { executeCommand: vi.fn() },
    window: {
      createTextEditorDecorationType: () => ({ dispose() {} }),
      onDidChangeActiveTextEditor: () => ({ dispose() {} }),
      get activeTextEditor() {
        return state.editor;
      },
      visibleTextEditors: [],
      showTextDocument: vi.fn(),
      showErrorMessage: vi.fn(async () => undefined),
    },
    workspace: { onDidChangeTextDocument: () => ({ dispose() {} }) },
    env: { openExternal: vi.fn() },
    Uri: { parse: (s: string) => s },
  };
});

vi.mock("../../extension/EditOutcomeTracker", () => ({
  editOutcomeTracker: { trackEditInteraction: vi.fn() },
}));

import * as vscode from "vscode";
import { VerticalDiffManager } from "./manager";

function fakeEditor(initial: string) {
  let text = initial;
  const offset = (p: { line: number; character: number }) => {
    const lines = text.split("\n");
    if (p.line >= lines.length) return text.length;
    const before = lines.slice(0, p.line).join("\n").length + (p.line ? 1 : 0);
    return before + Math.min(p.character, lines[p.line].length);
  };
  const document = {
    uri: { toString: () => "file:///w/a.ts" },
    version: 1,
    getText: (range?: any) =>
      range ? text.slice(offset(range.start), offset(range.end)) : text,
    lineAt: (i: number) => ({ text: text.split("\n")[i] ?? "" }),
    get lineCount() {
      return text.split("\n").length;
    },
  };
  const splice = (from: number, to: number, value: string) => {
    text = text.slice(0, from) + value + text.slice(to);
    document.version++;
  };
  return {
    document,
    selection: new vscode.Selection(
      new vscode.Position(0, 0),
      new vscode.Position(0, 0),
    ),
    setDecorations() {},
    revealRange() {},
    async edit(callback: (builder: any) => void) {
      callback({
        insert: (p: any, value: string) => splice(offset(p), offset(p), value),
        delete: (r: any) => splice(offset(r.start), offset(r.end), ""),
        replace: (r: any, value: string) =>
          splice(offset(r.start), offset(r.end), value),
      });
      return true;
    },
  };
}

const ORIGINAL = "a\nb\nc";

async function* stops(lines: DiffLine[], message = "socket hang up") {
  yield* lines;
  throw new Error(message);
}

function setup() {
  const sent: any[] = [];
  const webview = {
    request: vi.fn(async (type: string, data: any) => {
      if (type === "updateApplyState") sent.push(data);
    }),
  };
  state.editor = fakeEditor(ORIGINAL);
  const manager = new VerticalDiffManager(webview as any, {} as any, {} as any);
  return { manager, sent };
}

const apply = (
  manager: VerticalDiffManager,
  stream: AsyncGenerator<DiffLine>,
) => manager.streamDiffLines(stream, true, "stream", "call");

describe("a diff stream that throws part-way", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("says the diff failed, with the file as left, before the error", async () => {
    const { manager, sent } = setup();

    await expect(
      apply(manager, stops([{ type: "new", line: "x" }])),
    ).rejects.toThrow("socket hang up");

    // Already sent when the error arrives, and marked as not an accept
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      status: "closed",
      failed: true,
      fileContent: ORIGINAL,
    });
    expect(sent[0].rejected).toBeUndefined();
  });

  it("reports the file as it is when the revert cannot restore it", async () => {
    const { manager, sent } = setup();

    // A removed line not yet drawn back as red is not restored by the clear
    await expect(
      apply(manager, stops([{ type: "old", line: "a" }])),
    ).rejects.toThrow();

    expect(sent[0]).toMatchObject({ status: "closed", failed: true });
    expect(sent[0].fileContent).toBe(state.editor.document.getText());
    expect(sent[0].fileContent).not.toBe(ORIGINAL);
  });

  it("does not swallow an error it showed as a notification", async () => {
    const { manager } = setup();

    await expect(
      apply(manager, stops([], "lemonade server is not running")),
    ).rejects.toThrow("lemonade server is not running");
  });
});

describe("rejecting one block at a time", () => {
  async function diffed() {
    const { manager, sent } = setup();
    await manager.instantApplyDiff(ORIGINAL, "a\nB\nc", "stream", "call");
    sent.length = 0;
    return { manager, sent };
  }

  it("says the person rejected the diff when every block was rejected", async () => {
    const { manager, sent } = await diffed();

    await manager.acceptRejectVerticalDiffBlock(false, "file:///w/a.ts", 0);

    expect(sent[0]).toMatchObject({ status: "closed", rejected: true });
  });

  it("does not say so for an accepted block", async () => {
    const { manager, sent } = await diffed();

    await manager.acceptRejectVerticalDiffBlock(true, "file:///w/a.ts", 0);

    expect(sent[0].status).toBe("closed");
    expect(sent[0].rejected).toBeUndefined();
  });
});
