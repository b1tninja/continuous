import { act, screen } from "@testing-library/react";
import { IndexingProgressUpdate } from "core";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../../../../util/test/render";
import IndexingProgress from "./IndexingProgress";

async function show(update: IndexingProgressUpdate) {
  const { ideMessenger, store } = await renderWithProviders(
    <IndexingProgress />,
  );
  expect(store.getState().config.config.selectedModelByRole.embed).toBeFalsy();
  await act(async () => {
    ideMessenger.mockMessageToWebview("indexProgress", update);
  });
}

describe("indexing status without an embed model", () => {
  it("shows progress and completion", async () => {
    const { ideMessenger } = await renderWithProviders(<IndexingProgress />);
    await act(async () => {
      ideMessenger.mockMessageToWebview("indexProgress", {
        status: "indexing",
        progress: 0.5,
        desc: "Indexing a.ts",
      });
    });
    expect(screen.getByText("Indexing a.ts")).toBeTruthy();
    await act(async () => {
      ideMessenger.mockMessageToWebview("indexProgress", {
        status: "done",
        progress: 1,
        desc: "Indexing Complete",
      });
    });
    expect(screen.getByText("Indexing complete")).toBeTruthy();
    expect(screen.queryByText(/Skipped/)).toBeNull();
  });

  it("shows the actual error", async () => {
    await show({ status: "failed", progress: 0, desc: "disk is full" });
    expect(screen.getByText("disk is full")).toBeTruthy();
    expect(screen.queryByText(/Embeddings model/)).toBeNull();
  });

  it("shows warnings", async () => {
    await show({
      status: "done",
      progress: 1,
      desc: "Indexing completed with 1 warning(s)",
      warnings: ["Chunking: unreadable"],
    });
    expect(screen.getByText("1 warning during indexing")).toBeTruthy();
  });

  it("says how many large files were skipped", async () => {
    await show({
      status: "done",
      progress: 1,
      desc: "Indexing Complete (skipped 3 files over 5 MB)",
      skippedLargeFiles: 3,
    });
    expect(screen.getByText("Skipped 3 files over 5 MB")).toBeTruthy();
  });
});
