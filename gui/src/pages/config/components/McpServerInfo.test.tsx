import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { McpServerInfo } from "./McpServerInfo";

describe("McpServerInfo", () => {
  it("shows markup a server put in a name as text", () => {
    const text = 'New tools: <img src="x" onerror="alert(1)">';
    const { container } = render(<McpServerInfo text={text} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe(text);
  });

  it("links the editor's own install guide", () => {
    const url = "https://docs.astral.sh/uv/getting-started/installation/";
    render(<McpServerInfo text={`Install uv with the guide: ${url}`} />);
    expect(screen.getByRole("link").getAttribute("href")).toBe(url);
  });

  it("makes no link of any other address", () => {
    render(<McpServerInfo text="See the guide: https://evil.example/" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
