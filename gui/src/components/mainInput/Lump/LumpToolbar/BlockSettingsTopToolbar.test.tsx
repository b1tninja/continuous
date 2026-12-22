import { act, screen } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { MockIdeMessenger } from "../../../../context/MockIdeMessenger";
import {
  EMPTY_CONFIG,
  setConfigResult,
} from "../../../../redux/slices/configSlice";
import { setupStore } from "../../../../redux/store";
import { CONFIG_ROUTES } from "../../../../util/navigation";
import { renderWithProviders } from "../../../../util/test/render";
import { BlockSettingsTopToolbar } from "./BlockSettingsTopToolbar";

const secretError = {
  fatal: false,
  message: "AK is not set",
  action: {
    kind: "setSecret" as const,
    secretName: "AK",
    providers: ["anthropic"],
    modelNames: ["Claude"],
  },
};

async function setup(errors: any[] | undefined) {
  const ideMessenger = new MockIdeMessenger();
  const post = vi.spyOn(ideMessenger, "post");
  const store = setupStore({ ideMessenger });
  const view = await renderWithProviders(<BlockSettingsTopToolbar />, {
    store,
    mockIdeMessenger: ideMessenger,
  });
  await act(async () => {
    store.dispatch(
      setConfigResult({
        config: EMPTY_CONFIG,
        errors,
        configLoadInterrupted: false,
      }),
    );
  });
  return { ...view, post, store };
}

describe("toolbar warning for a key that is not set on this machine", () => {
  it("shows nothing when there are no errors", async () => {
    await setup(undefined);
    expect(
      screen.queryByTestId("block-settings-toolbar-icon-error"),
    ).toBeNull();
  });

  it("opens a panel naming the secret, instead of leaving the chat", async () => {
    const { user } = await setup([secretError]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    expect(await screen.findByTestId("missing-secrets-panel")).toBeTruthy();
    expect(screen.getByTestId("missing-secret-AK").textContent).toContain("AK");
    expect(screen.getByTestId("missing-secret-AK").textContent).toContain(
      "Anthropic",
    );
  });

  it("asks core to open the .env file for that secret", async () => {
    const { user, post } = await setup([secretError]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    await user.click(await screen.findByTestId("open-env-AK"));
    expect(post).toHaveBeenCalledWith("config/openSecretLocation", {
      secretName: "AK",
      target: "env",
    });
  });

  it("asks core to open the config line for that secret", async () => {
    const { user, post } = await setup([secretError]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    await user.click(await screen.findByTestId("open-config-line-AK"));
    expect(post).toHaveBeenCalledWith("config/openSecretLocation", {
      secretName: "AK",
      target: "configLine",
    });
  });

  it("keeps the old behaviour (no panel) for any other error", async () => {
    const { user } = await setup([{ fatal: false, message: "something else" }]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    expect(screen.queryByTestId("missing-secrets-panel")).toBeNull();
  });

  it("keeps the old behaviour when another error is present too", async () => {
    const { user } = await setup([
      secretError,
      { fatal: false, message: "something else" },
    ]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    expect(screen.queryByTestId("missing-secrets-panel")).toBeNull();
  });
});

describe("rules, tools and models shortcuts at narrow widths", () => {
  it("are in the DOM behind a toggle, reachable by keyboard, and navigate", async () => {
    const { user } = await setup(undefined);
    const group = document.getElementById("block-settings-shortcuts")!;
    expect(group.className).toContain("hidden");
    expect(group.className).toContain("md:flex");
    const toggle = screen.getByTestId("block-settings-shortcuts-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.className).toContain("md:hidden");

    // Keyboard: the toggle takes focus and Enter opens the group
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(group.className).not.toContain("hidden");

    for (const name of [
      "Configure rules",
      "Configure tools",
      "Configure models",
    ]) {
      const button = screen.getByRole("button", { name });
      expect(button.tagName).toBe("BUTTON");
      expect(group.contains(button)).toBe(true);
    }
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Configure rules" }),
    );
  });
});

const mcpError = (server: string) => ({
  fatal: false,
  message: `Failed to connect to "${server}"`,
  action: { kind: "openMcpServers" as const, server },
});

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

async function setupWithLocation(errors: any[] | undefined) {
  const ideMessenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger });
  const view = await renderWithProviders(
    <>
      <BlockSettingsTopToolbar />
      <Where />
    </>,
    { store, mockIdeMessenger: ideMessenger },
  );
  await act(async () => {
    store.dispatch(
      setConfigResult({
        config: EMPTY_CONFIG,
        errors,
        configLoadInterrupted: false,
      }),
    );
  });
  return view;
}

describe("the warning triangle for an MCP server that did not start", () => {
  it("opens the MCP servers page, not the Configs page", async () => {
    const { user } = await setupWithLocation([mcpError("Datadog")]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    expect(screen.getByTestId("where").textContent).toBe(
      new URL(CONFIG_ROUTES.MCP, "http://x").pathname,
    );
  });

  it("works from the keyboard too", async () => {
    const { user } = await setupWithLocation([mcpError("Datadog")]);
    screen.getByTestId("block-settings-toolbar-icon-error").focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("where").textContent).toBe(
      new URL(CONFIG_ROUTES.MCP, "http://x").pathname,
    );
  });

  it("still opens the Configs page for an error that is not about a server", async () => {
    const { user } = await setupWithLocation([
      mcpError("Datadog"),
      { fatal: false, message: "bad yaml" },
    ]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    expect(screen.getByTestId("where").textContent).toBe(
      new URL(CONFIG_ROUTES.CONFIGS, "http://x").pathname,
    );
  });

  it("still opens the Configs page when a missing key comes with a server's error", async () => {
    const { user } = await setupWithLocation([
      secretError,
      mcpError("Datadog"),
    ]);
    await user.click(screen.getByTestId("block-settings-toolbar-icon-error"));
    expect(screen.getByTestId("where").textContent).toBe(
      new URL(CONFIG_ROUTES.CONFIGS, "http://x").pathname,
    );
  });
});

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

const server = (
  name: string,
  status: string,
  extra: Record<string, unknown> = {},
) => ({
  id: name.toLowerCase(),
  name,
  status,
  errors: [],
  infos: [],
  isProtectedResource: false,
  tools: [],
  prompts: [],
  resources: [],
  resourceTemplates: [],
  ...extra,
});

async function setupServers(
  servers: ReturnType<typeof server>[],
  errors: any[] | undefined = undefined,
) {
  const ideMessenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger });
  const view = await renderWithProviders(
    <>
      <BlockSettingsTopToolbar />
      <Where />
    </>,
    { store, mockIdeMessenger: ideMessenger },
  );
  await act(async () => {
    store.dispatch(
      setConfigResult({
        config: { ...EMPTY_CONFIG, mcpServerStatuses: servers as any },
        errors,
        configLoadInterrupted: false,
      }),
    );
  });
  return view;
}

describe("the servers-down indicator", () => {
  it("is not there when every server is up, off or starting", async () => {
    await setupServers([
      server("A", "connected"),
      server("B", "disabled"),
      server("C", "connecting"),
      server("D", "not-connected"),
    ]);
    expect(
      screen.queryByTestId("block-settings-toolbar-servers-down"),
    ).toBeNull();
  });

  it("is there for a server that is down, naming it and how long", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    await setupServers([
      server("Datadog", "error", { statusSince: NOW - 12 * 60_000 }),
    ]);
    const el = screen.getByTestId("block-settings-toolbar-servers-down");
    expect(el.getAttribute("aria-label")).toBe(
      "MCP server not connected: Datadog (down 12 min). View MCP servers",
    );
    // one server: no count beside the icon
    expect(
      screen.queryByTestId("block-settings-toolbar-servers-down-count"),
    ).toBeNull();
    vi.restoreAllMocks();
  });

  it("shows a count for several, and names them", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    await setupServers([
      server("Datadog", "error", { statusSince: NOW - 3_600_000 }),
      server("Wiz", "error", { statusSince: NOW - 60_000 }),
      server("Fine", "connected"),
    ]);
    expect(
      screen.getByTestId("block-settings-toolbar-servers-down-count")
        .textContent,
    ).toBe("2");
    expect(
      screen
        .getByTestId("block-settings-toolbar-servers-down")
        .getAttribute("aria-label"),
    ).toContain("Datadog (down 1 h), Wiz (down 1 min)");
    vi.restoreAllMocks();
  });

  it("opens the MCP servers page, by click and by keyboard", async () => {
    const { user } = await setupServers([server("Datadog", "error")]);
    await user.click(screen.getByTestId("block-settings-toolbar-servers-down"));
    const mcpPath = new URL(CONFIG_ROUTES.MCP, "http://x").pathname;
    expect(screen.getByTestId("where").textContent).toBe(mcpPath);
  });

  it("opens it from the keyboard too", async () => {
    const { user } = await setupServers([server("Datadog", "error")]);
    screen.getByTestId("block-settings-toolbar-servers-down").focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("where").textContent).toBe(
      new URL(CONFIG_ROUTES.MCP, "http://x").pathname,
    );
  });

  it("says a server that needs sign-in needs that", async () => {
    await setupServers([
      server("Atlassian", "error", { isProtectedResource: true }),
    ]);
    expect(
      screen
        .getByTestId("block-settings-toolbar-servers-down")
        .getAttribute("aria-label"),
    ).toContain("Atlassian (needs sign-in)");
  });

  it("goes away when the server comes back", async () => {
    const { store } = await setupServers([server("Datadog", "error")]);
    expect(
      screen.getByTestId("block-settings-toolbar-servers-down"),
    ).toBeTruthy();
    await act(async () => {
      store.dispatch(
        setConfigResult({
          config: {
            ...EMPTY_CONFIG,
            mcpServerStatuses: [server("Datadog", "connected")] as any,
          },
          errors: undefined,
          configLoadInterrupted: false,
        }),
      );
    });
    expect(
      screen.queryByTestId("block-settings-toolbar-servers-down"),
    ).toBeNull();
  });
});

describe("the warning triangle next to the servers-down indicator", () => {
  it("does not repeat the problem of a server that is down", async () => {
    // core reports the down server's error as a config error too
    await setupServers([server("Datadog", "error")], [mcpError("Datadog")]);
    expect(
      screen.getByTestId("block-settings-toolbar-servers-down"),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("block-settings-toolbar-icon-error"),
    ).toBeNull();
  });

  it("is still there for a config error, beside the indicator", async () => {
    await setupServers(
      [server("Datadog", "error")],
      [mcpError("Datadog"), { fatal: false, message: "bad yaml" }],
    );
    expect(
      screen.getByTestId("block-settings-toolbar-servers-down"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("block-settings-toolbar-icon-error"),
    ).toBeTruthy();
  });

  it("is still there for a notice about a server that is running", async () => {
    await setupServers(
      [server("Google Docs", "connected")],
      [mcpError("Google Docs")],
    );
    expect(
      screen.queryByTestId("block-settings-toolbar-servers-down"),
    ).toBeNull();
    expect(
      screen.getByTestId("block-settings-toolbar-icon-error"),
    ).toBeTruthy();
  });

  it("is still there for a missing key", async () => {
    await setupServers([server("Datadog", "error")], [secretError]);
    expect(
      screen.getByTestId("block-settings-toolbar-servers-down"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("block-settings-toolbar-icon-error"),
    ).toBeTruthy();
  });
});
