import { act, screen, waitFor } from "@testing-library/react";
import type { ProviderSetupInfo } from "core/config/providerSetup";
import { detectLocalServers } from "core/llm/localServers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { resetCatalogueAnswers } from "../../pages/AddNewModel/configs/fetchProviderModels";
import { renderWithProviders } from "../../util/test/render";
import { ProviderSetupFlow } from "./ProviderSetupFlow";
import { LOOK_TIMEOUT_MS } from "./useLocalServerDetection";

/** The address the sandbox guest reaches its host's model server at. */
const GATEWAY = "http://172.19.144.1:18080/v1";

/** Five Bedrock models and one OpenAI-compatible server, all working. */
const CONFIGURED: ProviderSetupInfo = {
  connections: [
    {
      provider: "bedrock",
      connection: { region: "us-east-1" },
      key: { state: "none", envVar: "AWS_BEARER_TOKEN_BEDROCK" },
      models: ["a", "b", "c", "d", "e"].map((n) => ({ name: n, model: n })),
    },
    {
      provider: "openai",
      connection: { apiBase: GATEWAY },
      key: { state: "inline" },
      models: [{ name: "Local (qwen)", model: "qwen" }],
    },
  ],
  secureStorageAvailable: true,
  preferredKeyStorage: "secure",
  editable: true,
};

function messengerWith(
  detect: () => Promise<unknown>,
  setup: ProviderSetupInfo = CONFIGURED,
) {
  const messenger = new MockIdeMessenger();
  const h = messenger.responseHandlers as any;
  h["config/getProviderSetup"] = async () => setup;
  h["models/detectLocal"] = detect;
  h["models/fetch"] = async () => [];
  return messenger;
}

const flow = (messenger: MockIdeMessenger) =>
  renderWithProviders(<ProviderSetupFlow onDone={vi.fn()} />, {
    mockIdeMessenger: messenger,
  });

const found = () => screen.getByTestId("found-servers").textContent;

describe("Add a model: nothing to list under 'A server on this computer'", () => {
  beforeEach(() => resetCatalogueAnswers());
  afterEach(() => vi.useRealTimers());

  it("says where it looked, and that models already set up are elsewhere", async () => {
    // Only the gateway answers, as in the guest: nothing is on loopback
    const fetchFn = vi.fn(async (url: any) => {
      if (String(url).startsWith(GATEWAY)) {
        return new Response(JSON.stringify({ data: [{ id: "qwen" }] }));
      }
      throw new TypeError("fetch failed");
    });
    const messenger = messengerWith(() =>
      detectLocalServers({ fetchFn: fetchFn as unknown as typeof fetch }),
    );
    await flow(messenger);
    await waitFor(() => expect(found()).toContain("None found."));
    expect(found()).toContain(
      "127.0.0.1, ports 1234, 1337, 5000, 5001, 8000, 8080-8089, 11434, 30000",
    );
    expect(found()).toContain("enter its address");
    await waitFor(() =>
      expect(found()).toContain("6 models in your config are already set up"),
    );
  });

  it("says nothing about set-up models when the config has none", async () => {
    const messenger = messengerWith(async () => [], {
      ...CONFIGURED,
      connections: [],
    });
    await flow(messenger);
    await waitFor(() => expect(found()).toContain("None found."));
    expect(found()).not.toContain("already set up");
  });

  it("no answer within the wait is not reported as none found", async () => {
    vi.useFakeTimers();
    await flow(messengerWith(() => new Promise(() => {})));
    await act(async () => void vi.advanceTimersByTime(LOOK_TIMEOUT_MS));
    expect(found()).not.toContain("None found");
    expect(found()).toContain("No answer after 5 seconds");
    expect(found()).toContain("Look again");
  });

  it("a failed lookup is shown as a failure, also on 'Nothing yet'", async () => {
    const messenger = messengerWith(async () => {
      throw new Error("core is not running");
    });
    const { user } = await flow(messenger);
    await waitFor(() =>
      expect(found()).toContain("Could not look: core is not running"),
    );
    expect(found()).not.toContain("None found");
    await user.click(screen.getByRole("button", { name: 'See "Nothing yet"' }));
    expect(screen.getByTestId("ny-ollama-status").textContent).toBe(
      "Could not look: core is not running",
    );
  });
});
