import * as ideUtils from "core/util/ideUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyForEditTool } from "../../redux/thunks/handleApplyStateUpdate";
import { ClientToolExtras } from "./callClientTool";
import { editToolImpl } from "./editImpl";

vi.mock("uuid", () => ({ v4: vi.fn(() => "test-uuid") }));
vi.mock("core/util/ideUtils", () => ({
  resolveRelativePathInDir: vi.fn(),
  uniqueOpenFileInWorkspace: vi.fn(),
}));
vi.mock("../../redux/thunks/handleApplyStateUpdate", () => ({
  applyForEditTool: vi.fn(),
}));
vi.mock("../outsideEdits", () => ({ allowOutsideWorkspaceOf: () => false }));
vi.mock("./lockedEdit", () => ({
  withFileLockUntilClosed: async (
    _uri: string,
    _id: string,
    _extras: unknown,
    work: () => Promise<unknown>,
  ) => work(),
}));

const longFile = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");

describe("editToolImpl shrink guard", () => {
  let extras: ClientToolExtras;
  let readFile: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ideUtils.resolveRelativePathInDir).mockResolvedValue(
      "file:///dir/a.ts",
    );
    readFile = vi.fn().mockResolvedValue(longFile);
    extras = {
      getState: vi.fn(() => ({})) as any,
      dispatch: vi.fn() as any,
      ideMessenger: { ide: { readFile } } as any,
    };
  });

  it("refuses a short snippet with no placeholder over a long file", async () => {
    await expect(
      editToolImpl({ filepath: "a.ts", changes: "x = 1" }, "id", extras),
    ).rejects.toThrow(/Nothing was changed/);
    expect(applyForEditTool).not.toHaveBeenCalled();
  });

  it("applies a snippet that marks the unchanged parts", async () => {
    await editToolImpl(
      {
        filepath: "a.ts",
        changes: "// ... existing code ...\nx = 1\n// ... existing code ...",
      },
      "id",
      extras,
    );
    expect(applyForEditTool).toHaveBeenCalledTimes(1);
  });

  it("applies when the file cannot be read for the check", async () => {
    readFile.mockRejectedValue(new Error("nope"));
    await editToolImpl({ filepath: "a.ts", changes: "x = 1" }, "id", extras);
    expect(applyForEditTool).toHaveBeenCalledTimes(1);
  });
});
