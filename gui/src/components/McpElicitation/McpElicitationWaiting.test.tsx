import { act, fireEvent, screen } from "@testing-library/react";
import type { McpElicitRequest } from "core/context/mcp/mcpElicitationIde";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { mcpElicitationQueue } from "../../util/mcpElicitationQueue";
import { renderWithProviders } from "../../util/test/render";
import { McpElicitationWaiting } from "./McpElicitationWaiting";

const request = (id: string, server: string): McpElicitRequest => ({
  requestId: id,
  server,
  message: "m",
  fields: [],
});

beforeEach(() => mcpElicitationQueue.clear());
afterEach(() => mcpElicitationQueue.clear());

describe("McpElicitationWaiting", () => {
  it("renders nothing while no server waits", async () => {
    await renderWithProviders(<McpElicitationWaiting />, {
      mockIdeMessenger: new MockIdeMessenger(),
    });
    expect(screen.queryByTestId("mcp-elicitation-waiting-banner")).toBeNull();
  });

  it("says which server is waiting and how many more, and offers the chat", async () => {
    await renderWithProviders(<McpElicitationWaiting />, {
      mockIdeMessenger: new MockIdeMessenger(),
    });
    await act(async () => {
      mcpElicitationQueue.add(request("a", "Google Docs"));
      mcpElicitationQueue.add(request("b", "billing"));
    });
    expect(
      screen.getByTestId("mcp-elicitation-waiting-banner").textContent,
    ).toContain("Google Docs is waiting for your answer (and 1 more)");
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-chat"));
  });
});
