import { screen, waitFor } from "@testing-library/react";
import type {
  ProviderSetupConnection,
  ProviderSetupInfo,
} from "core/config/providerSetup";
import { describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { renderWithProviders } from "../../util/test/render";
import { ProviderSetupFlow } from "./ProviderSetupFlow";
import { toReview } from "./testSteps";

/**
 * Opening a connection that is already set up (Edit connection) shows how it
 * signs in today and replaces its key where the old one is read. Keys here
 * are obvious fakes.
 */

function messengerWith(
  connection: ProviderSetupConnection,
  preferredKeyStorage: "secure" | "env" = "secure",
) {
  const setup: ProviderSetupInfo = {
    connections: [connection],
    secureStorageAvailable: true,
    preferredKeyStorage,
    editable: true,
  };
  const messenger = new MockIdeMessenger();
  const saves: any[] = [];
  messenger.responseHandlers["config/getProviderSetup"] = async () => setup;
  messenger.responseHandlers["config/saveProviderModels"] = async (req) => {
    saves.push(req);
    return { saved: true };
  };
  return { messenger, saves };
}

const sonnet = [{ name: "Sonnet", model: "anthropic.claude-sonnet" }];

describe("ProviderSetupFlow: editing a connection", () => {
  it("opens a Bedrock profile connection with its profile, not as a key connection to be moved", async () => {
    const { messenger, saves } = messengerWith({
      provider: "bedrock",
      connection: { region: "eu-west-1", profile: "work" },
      models: sonnet,
      key: { state: "none" },
    });
    const { user } = await renderWithProviders(
      <ProviderSetupFlow
        initialProvider="bedrock"
        initialConnection={{ region: "eu-west-1", profile: "work" }}
        initialStep="credentials"
        onDone={vi.fn()}
      />,
      { mockIdeMessenger: messenger },
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Authentication") as HTMLSelectElement).value,
      ).toBe("profile"),
    );
    expect(
      (screen.getByLabelText("AWS profile name") as HTMLInputElement).value,
    ).toBe("work");
    expect(screen.queryByLabelText("Bedrock API key")).toBeNull();

    const next = screen.getByRole("button", { name: "Next" });
    await waitFor(() =>
      expect((next as HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(next);
    await screen.findByLabelText("Sonnet");
    // Nothing changed, so nothing to review: the connection is not moved
    expect(
      (screen.getByRole("button", { name: "Review" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(saves).toEqual([]);
  });

  it("opens a Bedrock connection with no key and no profile on default credentials, without asking for a key", async () => {
    const { messenger } = messengerWith({
      provider: "bedrock",
      connection: { region: "us-east-1" },
      models: sonnet,
      key: { state: "none" },
    });
    await renderWithProviders(
      <ProviderSetupFlow
        initialProvider="bedrock"
        initialConnection={{ region: "us-east-1" }}
        onDone={vi.fn()}
      />,
      { mockIdeMessenger: messenger },
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Authentication") as HTMLSelectElement).value,
      ).toBe("default"),
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
  });

  it("says the key in use is AWS_BEARER_TOKEN_BEDROCK and saves a replacement that takes precedence", async () => {
    const { messenger, saves } = messengerWith({
      provider: "bedrock",
      connection: { region: "us-east-1" },
      models: sonnet,
      key: { state: "none", envVar: "AWS_BEARER_TOKEN_BEDROCK" },
    });
    const { user } = await renderWithProviders(
      <ProviderSetupFlow
        initialProvider="bedrock"
        initialConnection={{ region: "us-east-1" }}
        onDone={vi.fn()}
      />,
      { mockIdeMessenger: messenger },
    );
    const current = await screen.findByTestId("current-key");
    expect(current.textContent).toMatch(/AWS_BEARER_TOKEN_BEDROCK/);
    expect(current.textContent).toMatch(/used instead/);
    expect(
      (screen.getByLabelText("Authentication") as HTMLSelectElement).value,
    ).toBe("apiKey");

    await user.type(screen.getByLabelText("Bedrock API key"), "fake-new-key");
    const next = screen.getByRole("button", { name: "Next" });
    await waitFor(() =>
      expect((next as HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(next);
    await screen.findByLabelText("Sonnet");
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].key).toMatchObject({
      storage: "secure",
      value: "fake-new-key",
    });
    expect(saves[0].from).toBeUndefined();
  });

  it("keeps a replacement key where the current one is read (secure storage), whatever was last chosen", async () => {
    const { messenger } = messengerWith(
      {
        provider: "anthropic",
        connection: {},
        models: [{ name: "Opus", model: "claude-opus" }],
        key: {
          state: "secret",
          secretName: "ANTHROPIC_API_KEY",
          storedIn: { secure: true, env: false },
        },
      },
      "env",
    );
    await renderWithProviders(
      <ProviderSetupFlow
        initialProvider="anthropic"
        initialConnection={{}}
        onDone={vi.fn()}
      />,
      { mockIdeMessenger: messenger },
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Keep the key in") as HTMLSelectElement).value,
      ).toBe("secure"),
    );
    expect(screen.getByTestId("current-key").textContent).toMatch(
      /ANTHROPIC_API_KEY in secure storage/,
    );
  });
});
