import { screen, waitFor, within } from "@testing-library/react";
import type { McpEnvPassthroughResponse } from "core/config/mcpWizard/envPassthrough";
import { beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { renderWithProviders } from "../../../util/test/render";
import { McpEnvPassthroughControl } from "./McpEnvPassthroughControl";

const FILE = "C:\\Users\\dev\\.continuous\\config.yaml";
const builtIn = [
  { name: "HTTPS_PROXY", set: true },
  { name: "TZ", set: false },
];

let m: MockIdeMessenger;
let own: McpEnvPassthroughResponse["own"];
let problem: string | undefined;
let writes: (string[] | null)[];

beforeEach(() => {
  m = new MockIdeMessenger();
  own = null;
  problem = undefined;
  writes = [];
  (m.responseHandlers as any)["mcp/getEnvPassthrough"] = async () => ({
    file: FILE,
    own,
    builtIn,
    ...(problem ? { problem } : {}),
  });
  (m.responseHandlers as any)["mcp/setEnvPassthrough"] = async (data: {
    names: string[] | null;
  }) => {
    writes.push(data.names);
    own = data.names?.map((name) => ({ name, set: false })) ?? null;
    return { ok: true, changed: true };
  };
});

async function open() {
  const r = await renderWithProviders(<McpEnvPassthroughControl />, {
    mockIdeMessenger: m,
  });
  await screen.findByTestId("fold-mcp-standard-vars");
  return r;
}

const summary = () =>
  screen.getByTestId("fold-summary-mcp-standard-vars").textContent;
const radio = (name: string) =>
  screen.getByRole("radio", { name, hidden: true }) as HTMLInputElement;
const toggle = () => screen.getByTestId("fold-toggle-mcp-standard-vars");

describe("standard variables for local MCP servers", () => {
  it("is folded, and when not set says what happens and names the built-in list", async () => {
    const { user } = await open();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(summary()).toBe(
      "Not set: your own local servers are given the built-in list of 2 variables, where the editor has them.",
    );
    await user.click(toggle());
    expect(radio("Not set").checked).toBe(true);
    const list = within(screen.getByTestId("mcp-env-names")).getAllByRole(
      "listitem",
    );
    expect(list.map((i) => i.textContent)).toEqual([
      "HTTPS_PROXY set",
      "TZ not set",
    ]);
    expect(writes).toEqual([]);
  });

  it("writes a list only on Save, starting from the built-in names", async () => {
    const { user } = await open();
    await user.click(toggle());
    await user.click(radio("My own list"));
    const box = screen.getByLabelText(
      "Variable names, one per line",
    ) as HTMLTextAreaElement;
    expect(box.value).toBe("HTTPS_PROXY\nTZ");
    expect(writes).toEqual([]);
    await user.clear(box);
    await user.type(box, "A{Enter}B");
    await user.click(screen.getByRole("button", { name: "Save list" }));
    await waitFor(() => expect(summary()).toBe("Set by you: A, B"));
    expect(writes).toEqual([["A", "B"]]);
  });

  it("passes none, and goes back to not set", async () => {
    const { user } = await open();
    await user.click(toggle());
    await user.click(radio("Pass none"));
    await waitFor(() => expect(summary()).toMatch(/^Set by you: pass none\./));
    await user.click(radio("Not set"));
    await waitFor(() => expect(summary()).toMatch(/^Not set:/));
    expect(writes).toEqual([[], null]);
  });

  it("writes nothing when a started list is cancelled", async () => {
    const { user } = await open();
    await user.click(toggle());
    await user.click(radio("My own list"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(radio("Not set").checked).toBe(true);
    expect(writes).toEqual([]);
  });

  it("shows why a save was refused and keeps what was typed", async () => {
    (m.responseHandlers as any)["mcp/setEnvPassthrough"] = async () => ({
      ok: false,
      error: "Not saved: config.yaml does not parse.",
    });
    const { user } = await open();
    await user.click(toggle());
    await user.click(radio("My own list"));
    await user.click(screen.getByRole("button", { name: "Save list" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not saved: config.yaml does not parse.",
    );
    expect(screen.getByLabelText("Variable names, one per line")).toBeDefined();
  });

  it("changes nothing while the file cannot be read", async () => {
    problem = "config.yaml does not parse (line 3). Fix the file first.";
    const { user } = await open();
    expect(summary()).toBe(problem);
    await user.click(toggle());
    expect(radio("Not set").closest("fieldset")!.disabled).toBe(true);
    expect(radio("Not set").checked).toBe(false);
  });
});
