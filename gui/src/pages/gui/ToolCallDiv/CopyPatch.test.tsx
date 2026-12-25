import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { clearKeptOpenState } from "../../../hooks/useKeptOpenState";
import { updateApplyState } from "../../../redux/slices/sessionSlice";
import { renderWithProviders } from "../../../util/test/render";
import { CreateFile } from "./CreateFile";
import { EditFile } from "./EditFile";
import { FindAndReplaceDisplay } from "./FindAndReplace";

const ROOT = "file:///Users/user/workspace1";

function messenger() {
  const ide = new MockIdeMessenger();
  ide.responses["getGitRootPath"] = ROOT;
  return ide;
}

const replace = {
  fileUri: `${ROOT}/src/a.ts`,
  relativeFilePath: "src/a.ts",
  editingFileContents: "one\r\ntwo\r\n",
  newFileContents: "one\r\n2\r\n",
  edits: [{ old_string: "two", new_string: "2" }],
  toolCallId: "call-1",
  historyIndex: 0,
};

const PATCH =
  "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n one\r\n-two\r\n+2\r\n";

const patchButton = () =>
  screen.queryByRole("button", { name: "Copy as patch" });

const edit = {
  relativeFilePath: "src/a.ts",
  changes: "// ... existing code ...\n2",
  toolCallId: "call-1",
  historyIndex: 0,
};

const applied = {
  streamId: "s",
  toolCallId: "call-1",
  filepath: `${ROOT}/src/a.ts`,
  originalFileContent: "one\r\ntwo\r\n",
};

describe("Copy as patch", () => {
  beforeEach(() => clearKeptOpenState());

  it("copies a find-and-replace card's change from the keyboard", async () => {
    const { user } = await renderWithProviders(
      <FindAndReplaceDisplay {...replace} />,
      { mockIdeMessenger: messenger() },
    );
    const button = patchButton()!;
    button.focus();
    await user.keyboard("{Enter}");

    await screen.findByRole("button", { name: "Copied" });
    expect(await navigator.clipboard.readText()).toBe(PATCH);
  });

  it("is not offered when the card has only the searched text", async () => {
    await renderWithProviders(
      <FindAndReplaceDisplay
        {...replace}
        editingFileContents={undefined}
        newFileContents={undefined}
      />,
      { mockIdeMessenger: messenger() },
    );
    expect(patchButton()).toBeNull();
  });

  it("names the repository root, not the workspace folder, when there is one", async () => {
    const ide = messenger();
    ide.responses["getGitRootPath"] = "file:///Users/user";
    const { user } = await renderWithProviders(
      <FindAndReplaceDisplay {...replace} />,
      { mockIdeMessenger: ide },
    );
    await user.click(patchButton()!);
    await screen.findByRole("button", { name: "Copied" });
    expect(await navigator.clipboard.readText()).toContain(
      "diff --git a/workspace1/src/a.ts b/workspace1/src/a.ts\n",
    );
  });

  it("copies nothing for a file outside the workspace, and says what to do", async () => {
    const ide = messenger();
    ide.responses["getGitRootPath"] = undefined;
    const toasts: unknown[] = [];
    ide.responseHandlers["showToast"] = async (data) => {
      toasts.push(data);
      return undefined as never;
    };
    const { user } = await renderWithProviders(
      <FindAndReplaceDisplay {...replace} fileUri="file:///elsewhere/a.ts" />,
      { mockIdeMessenger: ide },
    );
    await navigator.clipboard.writeText("untouched");
    await user.click(patchButton()!);

    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(JSON.stringify(toasts[0])).toContain("Open its folder");
    expect(await navigator.clipboard.readText()).toBe("untouched");
  });

  it("copies a created file as a new file", async () => {
    const { user } = await renderWithProviders(
      <CreateFile
        relativeFilepath="docs/n.md"
        fileContents={"a\nb"}
        historyIndex={0}
        patchable
      />,
      { mockIdeMessenger: messenger() },
    );
    await user.click(
      await screen.findByRole("button", { name: "Copy as patch" }),
    );
    await screen.findByRole("button", { name: "Copied" });
    expect(await navigator.clipboard.readText()).toBe(
      "diff --git a/docs/n.md b/docs/n.md\nnew file mode 100644\n--- /dev/null\n+++ b/docs/n.md\n@@ -0,0 +1,2 @@\n+a\n+b\n\\ No newline at end of file\n",
    );
  });

  it("is not offered for an overwrite or an append", async () => {
    await renderWithProviders(
      <CreateFile
        relativeFilepath="docs/n.md"
        fileContents="a"
        historyIndex={0}
        patchable={false}
      />,
      { mockIdeMessenger: messenger() },
    );
    await screen.findByRole("button", { name: "Copy code" });
    expect(patchButton()).toBeNull();
  });

  it("copies an edit_existing_file card's change once it is written", async () => {
    const { user, store } = await renderWithProviders(
      <EditFile
        relativeFilePath="src/a.ts"
        changes="// ... existing code ...\n2"
        toolCallId="call-1"
        historyIndex={0}
      />,
      { mockIdeMessenger: messenger() },
    );
    const state = {
      streamId: "s",
      toolCallId: "call-1",
      filepath: `${ROOT}/src/a.ts`,
      originalFileContent: "one\r\ntwo\r\n",
    };
    // While the change is still being written there is only its sketch
    await act(async () => {
      store.dispatch(
        updateApplyState({
          ...state,
          status: "streaming",
          fileContent: "sketch",
        }),
      );
    });
    expect(patchButton()).toBeNull();

    await act(async () => {
      store.dispatch(
        updateApplyState({
          ...state,
          status: "closed",
          fileContent: "one\r\n2\r\n",
        }),
      );
    });
    await user.click(patchButton()!);
    await screen.findByRole("button", { name: "Copied" });
    expect(await navigator.clipboard.readText()).toBe(PATCH);

    await act(async () => {
      store.dispatch(
        updateApplyState({
          ...state,
          status: "closed",
          rejected: true,
          fileContent: state.originalFileContent,
        }),
      );
    });
    expect(patchButton()).toBeNull();
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });

  // VS Code's vertical diff keeps the removed lines in the document until
  // the person accepts, and "done" carries that text
  it("is not offered while the diff waits to be accepted or rejected", async () => {
    const { store } = await renderWithProviders(<EditFile {...edit} />, {
      mockIdeMessenger: messenger(),
    });
    await act(async () => {
      store.dispatch(
        updateApplyState({
          ...applied,
          status: "done",
          fileContent: "one\r\ntwo\r\n2\r\n",
        }),
      );
    });
    expect(patchButton()).toBeNull();
    // Accepting one block of several keeps "done" with a half-resolved text
    await act(async () => {
      store.dispatch(
        updateApplyState({ streamId: "s", fileContent: "one\r\n2\r\n3" }),
      );
    });
    expect(patchButton()).toBeNull();
  });

  it("copies a file edit_existing_file created as a new file", async () => {
    const { user, store } = await renderWithProviders(<EditFile {...edit} />, {
      mockIdeMessenger: messenger(),
    });
    const created = { ...applied, originalFileContent: "" };
    await act(async () => {
      store.dispatch(
        updateApplyState({
          ...created,
          status: "streaming",
          createsFile: true,
          fileContent: "sketch",
        }),
      );
      // Later updates do not repeat the flag
      store.dispatch(
        updateApplyState({
          streamId: "s",
          status: "closed",
          fileContent: "a\n",
        }),
      );
    });
    await user.click(patchButton()!);
    await screen.findByRole("button", { name: "Copied" });
    expect(await navigator.clipboard.readText()).toBe(
      "diff --git a/src/a.ts b/src/a.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1,1 @@\n+a\n",
    );

    // Rejected: nothing was created, so there is nothing to copy
    await act(async () => {
      store.dispatch(
        updateApplyState({
          streamId: "s",
          status: "closed",
          rejected: true,
          fileContent: "",
        }),
      );
    });
    expect(patchButton()).toBeNull();
  });
});
