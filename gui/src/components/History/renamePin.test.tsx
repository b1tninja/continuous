import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { BaseSessionMetadata } from "core";
import { describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { setAllSessionMetadata } from "../../redux/slices/sessionSlice";
import { renderWithProviders } from "../../util/test/render";
import { History } from "./index";

const session = (id: string, title = id): BaseSessionMetadata => ({
  sessionId: id,
  title,
  dateCreated: String(Date.now()),
  workspaceDirectory: "",
});

async function renderHistory() {
  const messenger = new MockIdeMessenger();
  const live = [session("one", "First chat"), session("two", "Second chat")];
  const renames: { id: string; title: string }[] = [];
  const pins: { id: string; pinned: boolean }[] = [];
  messenger.responseHandlers["history/list"] = async () => live;
  messenger.responseHandlers["history/listTrash"] = async () => [];
  messenger.responseHandlers["history/rename"] = async (data) => {
    renames.push(data);
    const entry = live.find((s) => s.sessionId === data.id)!;
    entry.title = data.title;
    return { ...entry };
  };
  messenger.responseHandlers["history/pin"] = async (data) => {
    pins.push(data);
    const entry = live.find((s) => s.sessionId === data.id)!;
    if (data.pinned) entry.pinned = 1;
    else delete entry.pinned;
    return { ...entry };
  };
  const rendered = await renderWithProviders(<History />, {
    mockIdeMessenger: messenger,
  });
  act(() => {
    rendered.store.dispatch(setAllSessionMetadata(live.map((s) => ({ ...s }))));
  });
  return { ...rendered, renames, pins };
}

const titleInput = () =>
  document.querySelector<HTMLInputElement>("tr input[type=text]")!;

describe("Renaming a session in History", () => {
  it("saves the normalized title on Enter through core", async () => {
    const { renames } = await renderHistory();
    fireEvent.click(await screen.findByTestId("history-row-edit-0"));
    const input = titleInput();
    fireEvent.change(input, { target: { value: "  New   name " } });
    fireEvent.keyUp(input, { key: "Enter" });
    await waitFor(() =>
      expect(renames).toEqual([{ id: "one", title: "New name" }]),
    );
  });

  it("saves when the box is left", async () => {
    const { renames } = await renderHistory();
    fireEvent.click(await screen.findByTestId("history-row-edit-0"));
    const input = titleInput();
    fireEvent.change(input, { target: { value: "By blur" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(renames).toEqual([{ id: "one", title: "By blur" }]),
    );
  });

  it("does not save on Escape, even though the box is then left", async () => {
    const { renames } = await renderHistory();
    fireEvent.click(await screen.findByTestId("history-row-edit-0"));
    const input = titleInput();
    fireEvent.change(input, { target: { value: "Dropped" } });
    fireEvent.keyUp(input, { key: "Escape" });
    fireEvent.blur(input);
    await act(async () => {});
    expect(renames).toEqual([]);
  });

  it("does not save an empty or unchanged title", async () => {
    const { renames } = await renderHistory();
    fireEvent.click(await screen.findByTestId("history-row-edit-0"));
    fireEvent.change(titleInput(), { target: { value: "   " } });
    fireEvent.keyUp(titleInput(), { key: "Enter" });
    await act(async () => {});
    fireEvent.click(await screen.findByTestId("history-row-edit-0"));
    fireEvent.keyUp(titleInput(), { key: "Enter" });
    await act(async () => {});
    expect(renames).toEqual([]);
  });
});

describe("Pinning a session in History", () => {
  it("pins through core and lists the session in a Pinned group", async () => {
    const { pins } = await renderHistory();
    expect(screen.queryByTestId("history-pinned")).toBeNull();
    fireEvent.click(await screen.findByTestId("history-row-pin-1"));
    await waitFor(() => expect(pins).toEqual([{ id: "two", pinned: true }]));
    const group = await screen.findByTestId("history-pinned");
    expect(group.textContent).toContain("Pinned (1)");
    expect(group.textContent).toContain("Second chat");
  });

  it("unpins from the Pinned group", async () => {
    const { pins } = await renderHistory();
    fireEvent.click(await screen.findByTestId("history-row-pin-0"));
    await screen.findByTestId("history-pinned");
    fireEvent.click(await screen.findByTestId("history-row-pin-0"));
    await waitFor(() =>
      expect(pins.at(-1)).toEqual({ id: "one", pinned: false }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("history-pinned")).toBeNull(),
    );
  });
});

describe("Sorting History", () => {
  it("offers Recent, Title and Messages and marks the chosen one", async () => {
    await renderHistory();
    const title = await screen.findByTestId("history-sort-title");
    expect(
      screen.getByTestId("history-sort-recent").getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(title);
    expect(title.getAttribute("aria-pressed")).toBe("true");
  });
});
