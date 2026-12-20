import { screen, waitFor, within } from "@testing-library/react";
import type { ProviderSetupInfo } from "core/config/providerSetup";
import { describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { renderWithProviders } from "../../../util/test/render";
import { ProvidersCard } from "./ProvidersCard";

/**
 * Every provider in the selected config can be found and opened again from
 * Connections, including the ones the setup form cannot edit.
 */

const URI = "file:///home/someone/.continuous/config.yaml";

async function render(setup: ProviderSetupInfo) {
  const m = new MockIdeMessenger();
  m.responseHandlers["config/getProviderSetup"] = async () => setup;
  const post = vi.spyOn(m, "post");
  const view = await renderWithProviders(<ProvidersCard />, {
    mockIdeMessenger: m,
  });
  return { post, ...view };
}

const base: ProviderSetupInfo = {
  connections: [],
  secureStorageAvailable: true,
  preferredKeyStorage: "secure",
  editable: true,
  configUri: URI,
};

describe("ProvidersCard: ways back to every provider", () => {
  it("says the file is broken and opens it at the line, instead of claiming it is not a local YAML config", async () => {
    const { post, user } = await render({
      ...base,
      problem: "config.yaml cannot be read at line 6: bad indentation.",
      problemLine: 6,
    });
    const alert = await screen.findByTestId("providers-problem");
    expect(alert.textContent).toContain("line 6");
    expect(screen.queryByText(/not one/)).toBeNull();
    // No "add your first provider" while the existing ones cannot be read
    expect(screen.queryByTestId("providers-empty")).toBeNull();
    await user.click(
      within(alert).getByRole("button", { name: /Open config\.yaml/ }),
    );
    expect(post).toHaveBeenCalledWith("showLines", {
      filepath: URI,
      startLine: 5,
      endLine: 5,
    });
  });

  it("says what to do when the selected config is not a local file", async () => {
    await render({ ...base, editable: false, configUri: undefined });
    expect(
      (await screen.findByTestId("providers-not-editable")).textContent,
    ).toMatch(/choose a local config/i);
  });

  it("lists entries it cannot turn into a connection, with why, and opens each at its line", async () => {
    const { post, user } = await render({
      ...base,
      unlisted: [
        {
          name: "someone/some-model-block",
          line: 7,
          reason: "Comes from the block someone/some-model-block.",
        },
      ],
    });
    const row = await screen.findByTestId("unlisted-entry");
    expect(row.textContent).toContain("someone/some-model-block");
    expect(row.textContent).toContain("Comes from the block");
    expect(screen.queryByTestId("providers-empty")).toBeNull();
    await user.click(within(row).getByRole("button", { name: /Open/ }));
    expect(post).toHaveBeenCalledWith("showLines", {
      filepath: URI,
      startLine: 6,
      endLine: 6,
    });
  });

  it("opens a connection the form does not cover in the file, rather than as another provider's form", async () => {
    const { post, user, store } = await render({
      ...base,
      connections: [
        {
          provider: "acme-llm",
          connection: { apiBase: "https://llm.example.test" },
          models: [{ name: "Acme", model: "acme-1" }],
          key: { state: "none" },
          line: 12,
        },
      ],
    });
    const row = await screen.findByTestId("provider-row-acme-llm");
    const edit = within(row).getByRole("button", { name: "Edit connection" });
    expect((edit as HTMLButtonElement).disabled).toBe(true);
    await user.click(edit);
    expect(store.getState().ui.showDialog).toBe(false);
    await user.click(
      within(row).getByRole("button", { name: /Open in config\.yaml/ }),
    );
    expect(post).toHaveBeenCalledWith("showLines", {
      filepath: URI,
      startLine: 11,
      endLine: 11,
    });
  });

  it("says a Bedrock key comes from AWS_BEARER_TOKEN_BEDROCK, set outside the app", async () => {
    await render({
      ...base,
      connections: [
        {
          provider: "bedrock",
          connection: { region: "us-east-1" },
          models: [{ name: "Sonnet", model: "anthropic.claude-sonnet" }],
          key: { state: "none", envVar: "AWS_BEARER_TOKEN_BEDROCK" },
        },
      ],
    });
    const auth = await screen.findByTestId("provider-auth");
    expect(auth.textContent).toMatch(/AWS_BEARER_TOKEN_BEDROCK/);
    expect(auth.textContent).toMatch(/restart/i);
  });

  it("says a referenced key is only in the editor's environment, or nowhere", async () => {
    await render({
      ...base,
      connections: [
        {
          provider: "openai",
          connection: {},
          models: [{ name: "GPT", model: "gpt-5" }],
          key: {
            state: "secret",
            secretName: "OPENAI_KEY",
            storedIn: { secure: false, env: false, process: true },
          },
        },
        {
          provider: "anthropic",
          connection: {},
          models: [{ name: "Opus", model: "claude-opus" }],
          key: {
            state: "secret",
            secretName: "ANTHROPIC_KEY",
            storedIn: { secure: false, env: false },
          },
        },
      ],
    });
    await waitFor(() =>
      expect(screen.getAllByTestId("provider-auth")).toHaveLength(2),
    );
    const [inProcess, nowhere] = screen.getAllByTestId("provider-auth");
    expect(inProcess.textContent).toMatch(/environment variable OPENAI_KEY/);
    expect(nowhere.textContent).toMatch(/not found/i);
  });
});
