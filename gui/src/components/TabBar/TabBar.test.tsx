import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { setTabs } from "../../redux/slices/tabsSlice";
import { renderWithProviders } from "../../util/test/render";
import { TabBar } from "./TabBar";

let archived: { id: string; archived: boolean; at?: number }[] = [];

async function renderTabs() {
  const messenger = new MockIdeMessenger();
  messenger.responseHandlers["history/rename"] = async ({ id, title }) => ({
    sessionId: id,
    title,
    dateCreated: "0",
    workspaceDirectory: "",
  });
  // What the tab bar asked core to archive
  archived = [];
  messenger.responseHandlers["history/archive"] = async (data) => {
    archived.push(data);
    return {
      sessionId: data.id,
      title: "",
      dateCreated: "0",
      workspaceDirectory: "",
      archived: 1,
    };
  };
  const rendered = await renderWithProviders(<TabBar />, {
    mockIdeMessenger: messenger,
  });
  const current = rendered.store.getState().session.id;
  act(() => {
    rendered.store.dispatch(
      setTabs([
        { id: "t1", title: "Now", isActive: true, sessionId: current },
        { id: "t2", title: "Earlier", isActive: false, sessionId: "s-old" },
      ]),
    );
  });
  return rendered;
}

describe("TabBar session actions", () => {
  it("archives a tab's session and closes the tab", async () => {
    const { store } = await renderTabs();
    const tab = screen.getByText("Earlier").parentElement!;
    fireEvent.click(
      within(tab).getByRole("button", { name: "Archive Earlier" }),
    );
    await act(async () => {});
    expect(archived).toEqual([{ id: "s-old", archived: true }]);
    expect(store.getState().tabs.tabs.map((t) => t.id)).toEqual(["t1"]);
  });

  it("does not archive an open session that has nothing in it", async () => {
    const { store } = await renderTabs();
    const tab = screen.getByText("Now").parentElement!;
    fireEvent.click(within(tab).getByRole("button", { name: "Archive Now" }));
    await act(async () => {});
    expect(archived).toEqual([]);
  });

  it("renames a tab's session on double-click", async () => {
    const { store } = await renderTabs();
    fireEvent.doubleClick(screen.getByText("Earlier"));
    const input = screen.getByTestId("tab-rename-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  Plan  B " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await act(async () => {});
    expect(screen.queryByTestId("tab-rename-input")).toBeNull();
    expect(store.getState().tabs.tabs.find((t) => t.id === "t2")?.title).toBe(
      "Plan B",
    );
  });

  it("does not rename on Escape or to an empty title", async () => {
    const { store } = await renderTabs();
    fireEvent.doubleClick(screen.getByText("Earlier"));
    fireEvent.keyDown(screen.getByTestId("tab-rename-input"), {
      key: "Escape",
    });
    await act(async () => {});
    fireEvent.doubleClick(screen.getByText("Earlier"));
    const input = screen.getByTestId("tab-rename-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await act(async () => {});
    expect(store.getState().tabs.tabs.find((t) => t.id === "t2")?.title).toBe(
      "Earlier",
    );
  });

  it("opens a new session in a new tab", async () => {
    const { store } = await renderTabs();
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    await act(async () => {});
    const tabs = store.getState().tabs.tabs;
    expect(tabs).toHaveLength(3);
    expect(tabs.at(-1)!.isActive).toBe(true);
  });
});
