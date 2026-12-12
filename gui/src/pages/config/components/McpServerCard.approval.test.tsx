import { act, fireEvent, screen } from "@testing-library/react";
import type { MCPServerStatus, Tool } from "core";
import { beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { updateConfig } from "../../../redux/slices/configSlice";
import { renderWithProviders } from "../../../util/test/render";
import { McpServerCard } from "./McpServerCard";

const server = (over: Partial<MCPServerStatus> = {}) =>
  ({
    id: "github",
    name: "github",
    type: "stdio",
    command: "npx",
    args: [],
    status: "connected",
    errors: [],
    infos: [],
    prompts: [],
    resources: [],
    resourceTemplates: [],
    tools: [],
    isProtectedResource: false,
    configSource: "user",
    ...over,
  }) as MCPServerStatus;

const tool = (name: string, pending?: "new" | "added" | "changed"): Tool =>
  ({
    type: "function",
    function: { name: `github_${name}`, description: name },
    displayTitle: name,
    originalFunctionName: name,
    group: "github",
    readonly: false,
    ...(pending ? { mcpPendingApproval: pending } : {}),
  }) as Tool;

let m: MockIdeMessenger;
let approved: { id: string; tools: string[] | "all" }[];

async function show(s: MCPServerStatus, tools: Tool[]) {
  const r = await renderWithProviders(
    <McpServerCard
      server={s}
      allToolsOff={false}
      duplicateDetection={{}}
      allSaved={[]}
      onChanged={() => {}}
    />,
    { mockIdeMessenger: m },
  );
  await act(async () => {
    r.store.dispatch(
      updateConfig({
        ...r.store.getState().config.config,
        tools,
        mcpServerStatuses: [s],
      }),
    );
  });
  return r;
}

beforeEach(() => {
  m = new MockIdeMessenger();
  approved = [];
  (m.responseHandlers as any)["mcp/approveTools"] = async (data: any) => {
    approved.push(data);
    return {};
  };
});

describe("McpServerCard: connected but waiting for approval", () => {
  it("shows a warning state with the real count, and Approve all next to it", async () => {
    await show(server(), [tool("a", "new"), tool("b", "added"), tool("c")]);
    const header = screen.getByTestId("mcp-status-pending");
    expect(header.textContent).toBe(
      "Connected: 2 tools waiting for your approval",
    );
    expect(header.getAttribute("role")).toBe("status");
    const dot = screen.getByTestId("mcp-status-dot");
    expect(dot.className).toContain("bg-warning");
    expect(dot.getAttribute("aria-label")).toContain("2 tools waiting");

    // Approve all sits in the header row, not in the pending list below
    const all = screen.getByTestId("mcp-approve-all");
    expect(screen.getByTestId("mcp-pending-approval").contains(all)).toBe(
      false,
    );
    expect(all.textContent).toBe("Approve all 2");
    // Per-tool approval is still where it was
    expect(screen.getAllByTestId("mcp-approve-tool")).toHaveLength(2);

    await act(async () => {
      fireEvent.click(all);
    });
    expect(approved).toEqual([{ id: "github", tools: ["a", "b"] }]);
  });

  it("is green and has no Approve all when every tool is approved", async () => {
    await show(server(), [tool("a"), tool("b")]);
    expect(screen.queryByTestId("mcp-approve-all")).toBeNull();
    expect(screen.queryByTestId("mcp-status-pending")).toBeNull();
    expect(screen.getByTestId("mcp-status-dot").className).toContain(
      "bg-success",
    );
  });

  it("does not claim the connection for a server that is off", async () => {
    await show(server({ status: "disabled" }), [tool("a", "new")]);
    expect(screen.queryByTestId("mcp-status-pending")).toBeNull();
    expect(
      screen.getByTestId("mcp-status-dot").getAttribute("aria-label"),
    ).toBe("Status: Off");
  });
});
