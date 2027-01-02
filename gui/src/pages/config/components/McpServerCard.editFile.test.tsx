import { act, fireEvent, screen } from "@testing-library/react";
import type { MCPServerStatus } from "core";
import type { McpWizardListing } from "core/config/mcpWizard/protocolHandlers";
import { beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { renderWithProviders } from "../../../util/test/render";
import { McpServerCard } from "./McpServerCard";

const server = {
  id: "docs",
  name: "docs",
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
} as unknown as MCPServerStatus;

const listing = (file: string): McpWizardListing => ({
  name: "docs",
  scope: "user",
  file,
  transport: "stdio",
  target: "npx",
  secrets: [],
  envNames: [],
  headerNames: [],
});

let m: MockIdeMessenger;
let opened: { path: string }[];

async function clickEditFile(
  props: { saved?: McpWizardListing; sourceFile?: string } = {},
) {
  await renderWithProviders(
    <McpServerCard
      server={{ ...server, sourceFile: props.sourceFile } as MCPServerStatus}
      allToolsOff={false}
      duplicateDetection={{}}
      saved={props.saved}
      allSaved={[]}
      onChanged={() => {}}
    />,
    { mockIdeMessenger: m },
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Actions for docs" }));
  });
  await act(async () => {
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /Edit the\s+file/ }),
    );
  });
}

beforeEach(() => {
  m = new MockIdeMessenger();
  opened = [];
  (m.responseHandlers as any)["openFile"] = async (data: any) => {
    opened.push(data);
  };
});

describe("McpServerCard: Edit the file", () => {
  it("asks the editor for a URI, not the Windows path the list holds", async () => {
    await clickEditFile({
      saved: listing(
        "C:\\Users\\Zoë Müller\\.continuous\\mcpServers\\docs.yaml",
      ),
    });
    expect(opened).toEqual([
      {
        path: "file:///C:/Users/Zo%C3%AB%20M%C3%BCller/.continuous/mcpServers/docs.yaml",
      },
    ]);
    expect(screen.queryByTestId("mcp-file-note")).toBeNull();
  });

  it("passes a URI from the loaded config through unchanged", async () => {
    await clickEditFile({ sourceFile: "file:///c%3A/work/.mcp.json" });
    expect(opened).toEqual([{ path: "file:///c%3A/work/.mcp.json" }]);
  });

  it("says why when the editor could not open the file", async () => {
    (m.responseHandlers as any)["openFile"] = async () => {
      throw new Error("The file does not exist");
    };
    await clickEditFile({ saved: listing("C:\\gone\\docs.yaml") });
    const note = await screen.findByTestId("mcp-file-note");
    expect(note.textContent).toContain("Could not open C:\\gone\\docs.yaml");
    expect(note.textContent).toContain("The file does not exist");
    expect(note.getAttribute("role")).toBe("alert");
  });

  it("says so when there is no file at all, instead of doing nothing", async () => {
    await clickEditFile();
    const note = await screen.findByTestId("mcp-file-note");
    expect(note.textContent).toMatch(/There is no file to open/);
    expect(opened).toEqual([]);
  });
});
