import { act, screen, waitFor } from "@testing-library/react";
import type { ModelDescription } from "core";
import { describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { EMPTY_CONFIG, updateConfig } from "../../../redux/slices/configSlice";
import { setupStore } from "../../../redux/store";
import { buildChatRequest } from "../../../redux/util/buildChatRequest";
import { sessionReasoningAfterConfig } from "../../../util/sessionReasoning";
import { renderWithProviders } from "../../../util/test/render";
import InputToolbar from "../InputToolbar";

// Room for the full first entry ("Server default (unspecified)")
vi.mock("./widthTier", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useToolbarWidthTier: () => "wide",
}));

/** A local model no rule knows, on a server that said nothing of it. */
const unknownLocal: ModelDescription = {
  title: "my-finetune",
  model: "my-finetune-v2",
  provider: "openai",
  underlyingProviderName: "openai",
  apiBase: "http://127.0.0.1:8000/v1/",
};

/** The same model, its server's stored facts saying what it does. */
const withFacts = (
  thinking: Record<string, unknown>,
  model = unknownLocal,
): ModelDescription => ({
  ...model,
  serverFacts: {
    endpoint: "127.0.0.1:8000",
    base: "http://127.0.0.1:8000/v1",
    model: model.model,
    seenAt: new Date().toISOString(),
    facts: { fingerprint: "x", thinking: { from: "test", ...thinking } },
  } as ModelDescription["serverFacts"],
});

async function renderToolbar(model: ModelDescription) {
  const ideMessenger = new MockIdeMessenger();
  const calls: unknown[] = [];
  ideMessenger.responseHandlers["config/getSerializedProfileInfo"] = () =>
    new Promise(() => {});
  ideMessenger.responseHandlers["config/setModeModels"] = async (data) => {
    calls.push(data);
    return { saved: true };
  };
  const store = setupStore({ ideMessenger });
  const view = await renderWithProviders(
    <InputToolbar activeKey={null} onEnter={() => {}} isMainInput />,
    { store, mockIdeMessenger: ideMessenger },
  );
  await act(async () => {
    store.dispatch(
      updateConfig({
        ...EMPTY_CONFIG,
        selectedModelByRole: {
          ...EMPTY_CONFIG.selectedModelByRole,
          chat: model,
        },
        modelsByRole: { ...EMPTY_CONFIG.modelsByRole, chat: [model] },
      }),
    );
  });
  return { ...view, store, calls };
}

function requestOptions(store: ReturnType<typeof setupStore>) {
  return buildChatRequest({
    ...store.getState(),
    session: {
      ...store.getState().session,
      history: [
        {
          message: { id: "u1", role: "user", content: "hi" },
          contextItems: [],
        },
      ],
    },
  }).completionOptions;
}

const optionLabels = () =>
  Array.from(
    (screen.getByTestId("thinking-effort") as HTMLSelectElement).options,
  ).map((o) => o.textContent);

describe("the Thinking menu for a local model", () => {
  it("shows for a model nothing says thinks, starting on the server's default", async () => {
    const { store } = await renderToolbar(unknownLocal);
    expect(optionLabels()).toEqual([
      "Server default (unspecified)",
      "Off",
      "Low",
      "Medium",
      "High",
    ]);
    // The first entry sends nothing about thinking
    const options = requestOptions(store);
    expect(options.reasoning).toBeUndefined();
    expect(options.reasoningBudgetTokens).toBeUndefined();
  });

  it("sends Off and a level as chosen", async () => {
    const { user, store } = await renderToolbar(unknownLocal);
    await user.selectOptions(screen.getByLabelText("Thinking"), "off");
    await waitFor(() =>
      expect(
        store.getState().config.config.modeModels?.agent?.reasoningEffort,
      ).toBe("off"),
    );
    expect(requestOptions(store).reasoning).toBe(false);
    await user.selectOptions(screen.getByLabelText("Thinking"), "high");
    await waitFor(() => expect(requestOptions(store).reasoning).toBe(true));
    expect(requestOptions(store).reasoningBudgetTokens).toBe(16384);
  });

  it("names the default the server states", async () => {
    await renderToolbar(
      withFacts({ engine: "lmstudio", thinks: true, default: "on" }),
    );
    expect(optionLabels()[0]).toBe("Server default (thinking on)");
  });

  it("is hidden for a model the server says does not think, whatever its name", async () => {
    await renderToolbar(
      withFacts(
        { engine: "ollama", thinks: false },
        { ...unknownLocal, model: "qwen3.5:9b", title: "qwen3.5" },
      ),
    );
    expect(screen.queryByTestId("thinking-effort")).toBeNull();
  });

  it("offers Max where the server lists it (Basalt)", async () => {
    await renderToolbar(
      withFacts({
        engine: "basalt",
        thinks: true,
        levels: ["none", "low", "medium", "high", "max"],
      }),
    );
    expect(optionLabels()).toContain("Max");
  });

  it("is unchanged for a hosted model nothing says thinks", async () => {
    await renderToolbar({
      ...unknownLocal,
      apiBase: "https://api.example.com/v1/",
    });
    expect(screen.queryByTestId("thinking-effort")).toBeNull();
  });
});

describe("sessionReasoningAfterConfig for a server's default", () => {
  it("leaves the flag unset, so nothing is sent", () => {
    expect(
      sessionReasoningAfterConfig({
        supportsReasoning: true,
        thinksByDefault: true,
        reasoningDisabledOnModel: false,
        storedToggle: undefined,
        modeEffort: undefined,
        serverDefault: true,
      }),
    ).toBeUndefined();
  });
  it("a bulb choice still wins", () => {
    expect(
      sessionReasoningAfterConfig({
        supportsReasoning: true,
        reasoningDisabledOnModel: false,
        storedToggle: false,
        modeEffort: undefined,
        serverDefault: true,
      }),
    ).toBe(false);
  });
});
