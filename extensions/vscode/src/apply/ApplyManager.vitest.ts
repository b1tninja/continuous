import { beforeEach, describe, expect, it, vi } from "vitest";

const draft = {
  document: {
    uri: { toString: () => "untitled:Untitled-1", fsPath: "" },
    version: 1,
    getText: () => "",
  },
};

vi.mock("vscode", () => ({
  window: {
    showTextDocument: vi.fn(async () => draft),
    visibleTextEditors: [],
  },
  workspace: {
    openTextDocument: vi.fn(async () => draft.document),
  },
}));
vi.mock("../diff/vertical/manager", () => ({}));

import { ApplyManager } from "./ApplyManager";
import { forgetPendingNewFile } from "./pendingNewFile";

describe("ApplyManager", () => {
  beforeEach(() => forgetPendingNewFile("file:///w/new.ts"));

  // The GUI cannot tell a missing file from an empty one by its contents,
  // and a patch of each is written differently
  it("says that an edit of a missing file creates it", async () => {
    const request = vi.fn(async () => undefined);
    const manager = new ApplyManager(
      { fileExists: async () => false } as any,
      { request } as any,
      { instantApplyDiff: vi.fn() } as any,
      {} as any,
    );

    await manager.applyToFile({
      streamId: "s",
      filepath: "file:///w/new.ts",
      text: "a\n",
    });

    expect(request).toHaveBeenCalledWith(
      "updateApplyState",
      expect.objectContaining({
        status: "streaming",
        originalFileContent: "",
        createsFile: true,
      }),
    );
  });
});
