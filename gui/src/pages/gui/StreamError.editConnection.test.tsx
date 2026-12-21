import { act, screen, waitFor } from "@testing-library/react";
import type { ModelDescription } from "core";
import { describe, expect, it } from "vitest";

import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { setupStore } from "../../redux/store";
import { addAndSelectChatModel } from "../../util/test/config";
import { renderWithProviders } from "../../util/test/render";
import StreamErrorDialog from "./StreamError";

/**
 * A request refused for its key offers the way to replace that key: the
 * setup flow at the credentials of the model's connection.
 */

const bedrock: ModelDescription = {
  title: "Sonnet (Bedrock)",
  model: "anthropic.claude-sonnet",
  provider: "bedrock",
  underlyingProviderName: "bedrock",
};

async function render(error: Error, model: ModelDescription) {
  const ideMessenger = new MockIdeMessenger();
  ideMessenger.responseHandlers["config/getProviderSetup"] = async () => ({
    connections: [
      {
        provider: model.provider,
        connection: { region: "us-east-1" },
        models: [{ name: model.title, model: model.model }],
        key: { state: "none", envVar: "AWS_BEARER_TOKEN_BEDROCK" },
      },
    ],
    secureStorageAvailable: true,
    preferredKeyStorage: "secure",
    editable: true,
  });
  const store = setupStore({ ideMessenger });
  const rendered = await renderWithProviders(
    <StreamErrorDialog error={error} />,
    { store, mockIdeMessenger: ideMessenger },
  );
  await act(async () => {
    addAndSelectChatModel(store, ideMessenger, model);
  });
  return { ...rendered, store };
}

describe("stream error for a refused key", () => {
  it("offers to edit the connection of a Bedrock key that expired, not only to resubmit", async () => {
    const { user, store } = await render(
      new Error(
        "AccessDeniedException: Authentication failed: Please make sure your API Key is valid.\n\nBedrock rejected the API key in us-east-1. A short-term key only works in the region it was generated for, so `region` must match it; a long-term key may have expired or been revoked.",
      ),
      bedrock,
    );
    expect(screen.queryByText("Resubmit last message")).toBeNull();
    await user.click(
      await screen.findByRole("button", { name: /Edit connection/ }),
    );
    await waitFor(() =>
      expect(store.getState().ui.dialogMessage?.props).toMatchObject({
        initialProvider: "bedrock",
        initialConnection: { region: "us-east-1" },
        initialStep: "credentials",
      }),
    );
  });

  it("offers it on a 401 as well", async () => {
    const anthropic: ModelDescription = {
      title: "Opus",
      model: "claude-opus",
      provider: "anthropic",
      underlyingProviderName: "anthropic",
    };
    const { user, store } = await render(
      new Error("401 Unauthorized: invalid x-api-key"),
      anthropic,
    );
    await user.click(
      await screen.findByRole("button", { name: /Edit connection/ }),
    );
    await waitFor(() =>
      expect(store.getState().ui.dialogMessage?.props.initialStep).toBe(
        "credentials",
      ),
    );
  });
});
