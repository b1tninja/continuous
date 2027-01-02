import { render } from "ink-testing-library";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { MCPSelector } from "./MCPSelector.js";

const held = vi.hoisted(() => ({ service: undefined as unknown }));
vi.mock("../hooks/useService.js", () => ({
  useServices: () => ({ services: { mcp: { mcpService: held.service } } }),
}));

const DOWN = "\u001B[B";

async function open(config: object) {
  const connection = {
    config,
    status: "error",
    error: "The server stopped.",
    tools: [],
    prompts: [],
    warnings: [],
  };
  held.service = {
    getState: () => ({ connections: [connection] }),
    getServerLog: () => ({
      text: "listening\nout of memory",
      truncated: false,
      lines: 2,
    }),
  };
  const view = render(<MCPSelector onCancel={() => {}} />);
  const press = async (key: string, then: string) => {
    await vi.waitFor(() => expect(view.lastFrame()).toBeTruthy());
    await new Promise((r) => setTimeout(r, 50));
    view.stdin.write(key);
    await vi.waitFor(() => expect(view.lastFrame()).toContain(then), {
      timeout: 5000,
    });
  };
  await press("\r", "Server: docs");
  return { ...view, press };
}

describe("a server's log in /mcp", () => {
  it("is shown and hidden from the server's page", async () => {
    const view = await open({ name: "docs", command: "docs-mcp" });
    try {
      await view.press(DOWN, "➤ 📄 Show log");
      await view.press("\r", "out of memory");
      expect(view.lastFrame()).toContain("/mcp log docs");
      expect(view.lastFrame()).not.toContain("State: error");
      await view.press("\r", "State: error");
      expect(view.lastFrame()).not.toContain("out of memory");
    } finally {
      view.unmount();
    }
  });

  it("is not offered for a remote server", async () => {
    const view = await open({ name: "docs", url: "https://example.com/mcp" });
    expect(view.lastFrame()).not.toContain("Show log");
    view.unmount();
  });
});
