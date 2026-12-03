import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { renderWithProviders } from "../../../util/test/render";
import { McpServerLog } from "./McpServerLog";

let m: MockIdeMessenger;
let asked: { id: string }[];
let answer: () => unknown;

beforeEach(() => {
  m = new MockIdeMessenger();
  asked = [];
  answer = () => ({ text: "", truncated: false, lines: 0 });
  (m.responseHandlers as any)["mcp/getLog"] = async (data: { id: string }) => {
    asked.push(data);
    return answer();
  };
});

async function open() {
  const r = await renderWithProviders(<McpServerLog serverId="github" />, {
    mockIdeMessenger: m,
  });
  await r.user.click(screen.getByRole("button", { name: "Show log" }));
  return r;
}

describe("the server log panel", () => {
  it("asks for nothing until it is opened, then once", async () => {
    const r = await renderWithProviders(<McpServerLog serverId="github" />, {
      mockIdeMessenger: m,
    });
    expect(asked).toHaveLength(0);
    await r.user.click(screen.getByRole("button", { name: "Show log" }));
    await screen.findByText("This server has written nothing yet");
    expect(asked).toEqual([{ id: "github" }]);

    // Hiding and showing again does not ask again
    await r.user.click(screen.getByRole("button", { name: "Hide log" }));
    await r.user.click(screen.getByRole("button", { name: "Show log" }));
    expect(asked).toHaveLength(1);
  });

  it("shows the text as text, never as markup", async () => {
    const text = 'ready\n<img src="x" onerror="alert(1)">';
    answer = () => ({ text, truncated: false, lines: 2 });
    const { container } = await open();
    const block = await screen.findByTestId("mcp-log-text");
    expect(block.textContent).toBe(text);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText(/Older output was dropped/)).toBeNull();
  });

  it("says when older output was dropped", async () => {
    answer = () => ({ text: "a\nb", truncated: true, lines: 2 });
    await open();
    await screen.findByText(/Older output was dropped/);
  });

  it("Refresh asks again and shows the new text", async () => {
    answer = () => ({ text: "first", truncated: false, lines: 1 });
    const { user } = await open();
    await screen.findByText("first");
    answer = () => ({ text: "first\nsecond", truncated: false, lines: 2 });
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(screen.getByTestId("mcp-log-text").textContent).toBe(
        "first\nsecond",
      ),
    );
    expect(asked).toHaveLength(2);
  });

  it("copies the text it shows, and cannot copy an empty log", async () => {
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    answer = () => ({ text: "line one", truncated: false, lines: 1 });
    const { user } = await open();
    await screen.findByText("line one");
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("line one");
  });

  it("disables Copy for an empty log", async () => {
    await open();
    await screen.findByText("This server has written nothing yet");
    expect(
      (screen.getByRole("button", { name: "Copy" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("says so when the log cannot be read", async () => {
    answer = () => {
      throw new Error("boom");
    };
    await open();
    await screen.findByText("Could not read the log.");
  });
});
