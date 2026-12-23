import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { renderWithProviders } from "../../../util/test/render";
import { McpPanelKind, McpServerLog } from "./McpServerLog";

let m: MockIdeMessenger;
let asked: { method: string; id: string }[];
let answer: () => unknown;

beforeEach(() => {
  m = new MockIdeMessenger();
  asked = [];
  answer = () => ({ text: "", truncated: false, lines: 0 });
  for (const method of ["mcp/getLog", "mcp/getEvents"]) {
    (m.responseHandlers as any)[method] = async (data: { id: string }) => {
      asked.push({ method, id: data.id });
      return answer();
    };
  }
});

async function open() {
  const r = await renderWithProviders(
    <McpServerLog serverId="datadog" kind={McpPanelKind.History} />,
    { mockIdeMessenger: m },
  );
  await r.user.click(screen.getByRole("button", { name: "Show history" }));
  return r;
}

describe("the server history panel", () => {
  it("asks for the events, not the log, and only when opened", async () => {
    const r = await renderWithProviders(
      <McpServerLog serverId="datadog" kind={McpPanelKind.History} />,
      { mockIdeMessenger: m },
    );
    expect(asked).toHaveLength(0);
    await r.user.click(screen.getByRole("button", { name: "Show history" }));
    await screen.findByText("Nothing has happened to this server yet");
    expect(asked).toEqual([{ method: "mcp/getEvents", id: "datadog" }]);
    expect(screen.getByRole("button", { name: "Hide history" })).toBeTruthy();
  });

  it("shows the lines, as text, in their own block", async () => {
    const text =
      "12-21 16:44:50  connected (2.1 s)\n12-21 18:02:11  stopped after 1 h 17 min up: The server stopped.";
    answer = () => ({ text, truncated: false, lines: 2 });
    await open();
    const block = await screen.findByTestId("mcp-history-text");
    expect(block.textContent).toBe(text);
    expect(block.getAttribute("aria-label")).toBe("Server history");
    expect(screen.queryByTestId("mcp-log-text")).toBeNull();
  });

  it("is not markup: a detail that looks like a tag stays text", async () => {
    answer = () => ({
      text: 'did not start: <img src="x" onerror="alert(1)">',
      truncated: false,
      lines: 1,
    });
    const { container } = await open();
    await screen.findByTestId("mcp-history-text");
    expect(container.querySelector("img")).toBeNull();
  });

  it("says when older events were dropped, in its own words", async () => {
    answer = () => ({ text: "a\nb", truncated: true, lines: 2 });
    await open();
    await screen.findByText(
      "Older events were dropped. Showing the most recent 2.",
    );
    expect(screen.queryByText(/Older output was dropped/)).toBeNull();
  });

  it("says so when the history cannot be read", async () => {
    answer = () => {
      throw new Error("boom");
    };
    await open();
    await screen.findByText("Could not read the history.");
  });

  it("the history and the log panels on one card do not share an id or a test id", async () => {
    const r = await renderWithProviders(
      <>
        <McpServerLog serverId="datadog" kind={McpPanelKind.History} />
        <McpServerLog serverId="datadog" />
      </>,
      { mockIdeMessenger: m },
    );
    await r.user.click(screen.getByRole("button", { name: "Show history" }));
    await r.user.click(screen.getByRole("button", { name: "Show log" }));
    await screen.findByText("Nothing has happened to this server yet");
    await screen.findByText("This server has written nothing yet");
    const ids = Array.from(document.querySelectorAll("[id]")).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(screen.getAllByTestId("mcp-server-history")).toHaveLength(1);
    expect(screen.getAllByTestId("mcp-server-log")).toHaveLength(1);
  });
});
