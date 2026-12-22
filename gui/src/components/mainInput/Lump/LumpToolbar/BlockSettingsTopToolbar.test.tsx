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
